import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { requireThat } from '../lib/policy.mjs';
import { runtimePolicy } from '../lib/configuration.mjs';
import { verifyStart } from '../lib/approval-channel.mjs';
import { ApprovalHub, openLedger } from './engine.mjs';
import { createSlack } from './slack.mjs';
import { createTeams } from './teams.mjs';
import { createJiraSource } from './jira-source.mjs';

const endpoints=new Map([
  ['/approvals/start',['start','application/json',2048]],
  ['/slack/actions',['slack','application/x-www-form-urlencoded',128*1024]],
  ['/api/messages',['teams','application/json',64*1024]]
]);

function reply(response,status,body) {
  if (response.headersSent) return;
  response.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store',
    'x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; frame-ancestors 'none'"});
  response.end(body===undefined?'':JSON.stringify(body));
}
export async function startServer({hub,key,port=0,now=Date.now}) {
  requireThat(Number.isInteger(port) && port>=0 && port<=65535 && /^[0-9a-f]{64}$/.test(key),'APP_SERVER_SETTINGS');
  const handler=async(req,res)=>{
    if(req.method==='GET' && req.url==='/healthz'){
      const {ready}=hub.health();
      return reply(res,ready?200:503,{ready});
    }
    const route=endpoints.get(req.url);
    if(!route)return reply(res,404);
    if(req.method!=='POST')return reply(res,405);
    const [name,type,limit]=route;
    if(Number(req.headers['content-length'])>limit)return reply(res,413);
    const contentType=req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if(contentType!==type || req.headers['content-encoding'])return reply(res,415);
    for(const h of ['authorization','x-slack-signature','x-slack-request-timestamp','x-poc-time','x-poc-signature','content-type']){
      if(req.headersDistinct[h]?.length>1)return reply(res,400);
    }
    let size=0;
    const chunks=[];
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size+=chunk.length;
      if(size>limit){req.resume();return reply(res,413);}
      chunks.push(chunk);
    }
    const raw=Buffer.concat(chunks);
    if(!hub.health().ready)return reply(res,503);
    if(name==='start'){
      const request=verifyStart(raw,req.headers,key,now());
      try {
        const {sent}=await hub.start(request);
        return reply(res,202,{sent});
      } catch {return reply(res,409);}
    }
    const adapter=hub.channels[name];
    const verified=await adapter.verify(raw,req.headers);
    const state=hub.accept(name,verified);
    if(name==='slack')return reply(res,200);
    const ack=adapter.ack(state);
    return reply(res,ack.status,ack.body);
  };
  const server=createServer({requestTimeout:15_000,headersTimeout:10_000,maxHeaderSize:16*1024},(req,res)=>{
    handler(req,res).catch(()=>reply(res,403));
  });
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  return {origin:'http://127.0.0.1:'+server.address().port,async stop(){
    await new Promise((yes,no)=>server.close(err=>err?no(err):yes()));
    await hub.drain();
  }};
}

const root=fileURLToPath(new URL('../',import.meta.url));
function externalFile(file) {
  requireThat(typeof file==='string' && isAbsolute(file),'APP_EXTERNAL_FILE_REQUIRED');
  const path=realpathSync(file);
  const rel=relative(root,path);
  requireThat(isAbsolute(rel) || rel.split(/[\\/]/)[0]==='..','APP_EXTERNAL_FILE_REQUIRED');
  return path;
}
const readJSON=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export function configure(config) {
  requireThat(config.enabled===true && config.synthetic===true && Number.isInteger(config.port) &&
    config.port>=1024 && config.port<65536 && config.setup?.privateCode===true &&
    /^[0-9a-f]{64}$/.test(config.startKey) && /^[0-9a-f]{64}$/.test(config.ledgerKey) &&
    [config.customer,config.planner].every(id=>typeof id==='string' && /^\S+$/.test(id)), 'APP_DISABLED_OR_INVALID');
  const policy=runtimePolicy(readJSON(resolve(root,'config/policy.json')),
    readJSON(resolve(root,'config/jira-mapping.example.json')),{
      POC_REPOSITORY:config.setup.repository,JIRA_BASE_URL:config.setup.jiraOrigin,
      POC_SETUP_JSON:JSON.stringify(config.setup),POC_LIVE_ENABLED:'true',POC_PRIVATE_CODE:'true',
      POC_CUSTOMER_APPROVERS_JSON:JSON.stringify([config.customer]),POC_PLAN_APPROVERS_JSON:JSON.stringify([config.planner])
    });
  const {slack,teams,jira}=config;
  const channels={slack:createSlack(slack),teams:createTeams(teams)};
  const users={slack:slack.approverId,teams:teams.approverId,customer:config.customer,site:policy.jiraOrigin,
    team:slack.teamId,slackApp:slack.appId,bot:teams.appId,conversation:teams.conversationId,tenant:teams.tenantId};
  const tokenPath=externalFile(jira.customerTokenFile);
  const credentials=[config.startKey,config.ledgerKey,slack.signingSecret,slack.botToken,teams.appSecret,jira.readerToken];
  requireThat(credentials.every(k=>typeof k==='string' && k.trim()) && new Set(credentials).size===credentials.length,
    'APP_KEYS_MUST_DIFFER');
  const customerToken=()=>{
    const access=readFileSync(externalFile(tokenPath),'utf8').trim();
    requireThat(access && !/\s/.test(access) && !credentials.includes(access),'APP_CUSTOMER_TOKEN_REQUIRED');
    return access;
  };
  customerToken();
  const source=createJiraSource({policy,cloudId:jira.cloudId,email:jira.readerEmail,token:jira.readerToken,customerToken});
  return {channels,users,source};
}

async function serve(file,checkOnly) {
  const config=readJSON(externalFile(file));
  const setup=configure(config);
  if (checkOnly) {
    console.log(JSON.stringify({configuration:'PASS',remoteCheck:'NOT_RUN',listening:false}));
    return;
  }
  const store=openLedger(resolve(dirname(externalFile(file)),'approval-state'),config.ledgerKey);
  const hub=new ApprovalHub({store,...setup});
  let server;
  try {
    await hub.reconcile();
    server=await startServer({hub,key:config.startKey,port:config.port});
  } catch (err) {store.close();throw err;}
  console.log(JSON.stringify({origin:server.origin,...hub.health()}));
  let check,stopping=false;
  const timer=setInterval(()=>{
    if(check)return;
    check=hub.reconcile().then(()=>console.log(JSON.stringify(hub.health()))).catch(()=>{
      console.error('APP_RECONCILE_FAILED');
    }).finally(()=>{check=null;});
  },60_000);
  const stop=async()=>{
    if(stopping)return;
    stopping=true;
    clearInterval(timer);
    try {await server.stop();await check;} finally {store.close();}
  };
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>stop().catch(()=>{process.exitCode=1;}));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const checkOnly=process.argv[2]==='--check';
  serve(process.argv.length===(checkOnly?4:3)?process.argv.at(-1):undefined,checkOnly).catch(()=>{
    console.error('APP_NOT_STARTED · 비공개 설정, 승인 권한, 서명키, 포트와 잠금 기록을 확인하세요.');
    process.exitCode=1;
  });
}
