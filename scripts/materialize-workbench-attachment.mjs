// Trusted dispatcher helper: input is private NDJSON from the owner-scoped attachment MCP.
// Never print attachment content or bytes. Verify each slice/chunk and full file.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import readline from 'node:readline';import {execFileSync} from 'node:child_process';
try{if(process.stdin.isTTY)execFileSync('stty',['-echo','-icanon'],{stdio:['inherit','ignore','ignore']})}catch{}
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),HEX=/^[0-9a-f]{64}$/;
const rl=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
let h=null,parts=[],chunk=[],total=0,idx=0,offset=0,chunkHash=null,done=false;
try{
 for await(const line of rl){
  const x=JSON.parse(line);
  if(!h){if(!x||typeof x.name!=='string'||Buffer.byteLength(x.name)>240||!x.name||/[\\/\x00-\x1f\x7f]/.test(x.name)||x.name.startsWith('.')||!Number.isSafeInteger(x.size)||x.size<1||x.size>5242880||!HEX.test(x.sha256))throw Error('invalid manifest');h=x;process.stdout.write('Manifest received\n');continue}
  if(x.end===true){if(offset!==0||total!==h.size)throw Error('incomplete attachment');const data=Buffer.concat(parts);if(data.length!==h.size||hash(data)!==h.sha256)throw Error('file hash mismatch');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dotwb-attachment-')),file=path.join(dir,h.name);fs.writeFileSync(file,data,{flag:'wx',mode:0o600});console.log(JSON.stringify({file,size:data.length,sha256:h.sha256}));done=true;break}
  if(!Number.isSafeInteger(x.index)||x.index!==idx||x.offset!==offset||!HEX.test(x.chunkSHA256)||x.fileSHA256!==h.sha256||typeof x.dataBase64!=='string'||x.dataBase64.length>33000||!Number.isSafeInteger(x.size)||x.size<1||x.size>24576||!Number.isSafeInteger(x.chunkSize)||x.chunkSize!==Math.min(262144,h.size-idx*262144))throw Error('invalid slice');const b=Buffer.from(x.dataBase64,'base64');if(b.length!==x.size||b.toString('base64')!==x.dataBase64||total+b.length>h.size||offset+b.length>x.chunkSize)throw Error('invalid base64 or size');if(chunkHash===null)chunkHash=x.chunkSHA256;if(chunkHash!==x.chunkSHA256)throw Error('chunk hash changed');chunk.push(b);total+=b.length;offset+=b.length;if(offset===x.chunkSize){if(x.nextOffset!==null||hash(Buffer.concat(chunk))!==chunkHash)throw Error('chunk hash mismatch');parts.push(Buffer.concat(chunk));chunk=[];chunkHash=null;idx++;offset=0}else if(x.nextOffset!==offset)throw Error('slice mismatch')
 }if(!done)throw Error('unfinished upload')
}catch(e){console.error('Attachment materialization failed: '+e.message);process.exitCode=1}
finally{rl.close();try{if(process.stdin.isTTY)execFileSync('stty',['echo','icanon'],{stdio:['inherit','ignore','ignore']})}catch{}}
