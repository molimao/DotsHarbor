// One SQLite snapshot for the task list. A later, separate read could mix the
// pending count from before a reply with an unread count from after it.
async function queueSummary(req,env){
 const u=new URL(req.url);
 if(u.pathname!=='/api/queue-summary')return null;
 const id=owner(req,env);
 if(!id)return json({error:'access denied'},403);
 if(req.method!=='GET')return json({error:'method not allowed'},405);
 try{
  const rows=await env.DB.prepare(`
   WITH pending AS (
    SELECT m.task_id,m.status,
     CASE WHEN m.status<>'needs_attention' THEN NULL
      WHEN EXISTS(SELECT 1 FROM workbench_messages reply WHERE reply.owner_id=m.owner_id
       AND reply.task_id=m.task_id AND reply.reply_to=m.id AND reply.role='assistant' AND reply.status='needs_attention')
      THEN 'awaiting_action' ELSE 'unverified' END AS attention,COUNT(*) AS n
    FROM workbench_messages m
    WHERE m.owner_id=? AND m.role='user' AND m.status IN ('queued','processing','needs_attention')
     AND m.cancelled_at IS NULL
     AND NOT EXISTS(SELECT 1 FROM workbench_conversation_dispositions d WHERE d.owner_id=m.owner_id AND d.task_id=m.task_id AND d.state<>'active')
     AND NOT EXISTS(SELECT 1 FROM workbench_sessions ss WHERE ss.owner_id=m.owner_id AND ss.id=m.task_id AND ss.archived=1)
     AND (m.status<>'needs_attention' OR NOT ${choiceAnswered('m')})
    GROUP BY m.task_id,m.status,attention ORDER BY m.task_id,m.status,attention LIMIT 3000
   ), activity AS (
    SELECT task_id,MAX(updated_at) AS stamp FROM workbench_messages WHERE owner_id=?
    GROUP BY task_id ORDER BY stamp DESC,task_id LIMIT 2000
   ), unread AS (
    SELECT s.task_id,COUNT(*) AS n FROM workbench_reply_sequence s
    LEFT JOIN workbench_read_receipts r ON r.owner_id=s.owner_id AND r.task_id=s.task_id
    WHERE s.owner_id=? AND s.seq>COALESCE(r.read_seq,0) AND ${unreadActive}
    GROUP BY s.task_id
   )
   SELECT 'revision' AS kind,NULL AS task_id,NULL AS detail,COALESCE((SELECT revision FROM workbench_owner_revision WHERE owner_id=?),0) AS n
   UNION ALL SELECT status,task_id,attention,n FROM pending
   UNION ALL SELECT 'latest',task_id,stamp,NULL FROM activity
   UNION ALL SELECT 'unread',task_id,NULL,n FROM unread
  `).bind(id,id,id,id).all();
  const tasks=Object.create(null),latest=Object.create(null),unreadByTask=Object.create(null);
  let revision=null,unreadTotal=0;
  for(const {kind,task_id:key,detail,n} of rows.results){
   if(kind==='revision'){revision=n;continue}
   if(kind==='latest'){latest[key]=detail;continue}
   if(kind==='unread'){unreadByTask[key]=n;unreadTotal+=n;continue}
   const task=tasks[key]??={queued:0,processing:0,needs_attention:0};
   task[kind]+=n;
   if(kind==='needs_attention'){
    const field=detail==='awaiting_action'?'awaitingAction':'unverified';
    task[field]=(task[field]||0)+n;
   }
  }
  if(!Number.isSafeInteger(revision)||revision<0)throw Error('bad revision');
  return json({revision,tasks,latest,unreadByTask,unreadTotal})
 }catch{return json({error:'summary unavailable'},503)}
}

async function revisionRoute(req,env){const u=new URL(req.url),task=u.pathname==='/api/message-revision';if(!task&&u.pathname!=='/api/queue-revision')return null;const id=owner(req,env);if(!id)return json({error:'access denied'},403);if(req.method!=='GET')return json({error:'method not allowed'},405);if(req.headers.has('origin')&&req.headers.get('origin')!==u.origin)return json({error:'cross origin denied'},403);try{let r;if(task){const t=u.searchParams.get('taskId');if([...u.searchParams.keys()].length!==1||!validTaskId(t)||scheduleTaskId(t)||!await knownTask(env.DB,id,t))return json({error:'unknown task'},404);r=await env.DB.prepare('SELECT revision FROM workbench_task_revision WHERE owner_id=? AND task_id=?').bind(id,t).first()}else{if(u.search)return json({error:'invalid query'},400);r=await env.DB.prepare('SELECT revision FROM workbench_owner_revision WHERE owner_id=?').bind(id).first()}const revision=r?Number(r.revision):0;if(!Number.isSafeInteger(revision)||revision<0)throw Error('invalid revision');return json({revision})}catch{return json({error:'revision unavailable'},503)}}
