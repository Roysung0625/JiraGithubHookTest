import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createTeams } from '../../miniapp/teams.mjs';
import { createSlack } from '../../miniapp/slack.mjs';

// Synthetic providers for local HTTP and the ten-step Git scenario. No real
// app secrets, cloud access or override of signature checks.
const issuer='https://api.botframework.com';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const signingKey={...publicKey.export({format:'jwk'}),kid:'local-key',use:'sig',endorsements:['msteams']};
export function syntheticChannels(now) {
  const slack={appId:'ADEMO0001',teamId:'TDEMO0001',approverId:'UDEMO0001',
    signingSecret:randomBytes(32).toString('hex'),botToken:'offline-test-bot'};
  const teams={appId:'11111111-1111-4111-8111-111111111111',tenantId:'22222222-2222-4222-8222-222222222222',
    approverId:'33333333-3333-4333-8333-333333333333',serviceUrl:'https://smba.trafficmanager.net/apac/',
    conversationId:'a:offline-personal-conversation',appSecret:'simulation'};
  const users={slack:slack.approverId,teams:teams.approverId};
  const history=[];
  const channel='DDEMO0001';
  const messages=teams.serviceUrl+'v3/conversations/'+encodeURIComponent(teams.conversationId)+'/activities';
  const fetcher=async(input,opts)=>{
    const url=String(input);
    assert.equal(opts.redirect,'error');
    if(url==='https://login.botframework.com/v1/.well-known/openidconfiguration')
      return Response.json({issuer,jwks_uri:'https://login.botframework.com/v1/.well-known/keys',id_token_signing_alg_values_supported:['RS256']});
    if(url==='https://login.botframework.com/v1/.well-known/keys')return Response.json({keys:[signingKey]});
    if(url==='https://login.microsoftonline.com/'+teams.tenantId+'/oauth2/v2.0/token')
      return Response.json({access_token:'simulated-grant',expires_in:3600,token_type:'Bearer'});
    if (url===messages.replace('/activities','/pagedmembers?pageSize=50')) return Response.json({
      members:[{id:'29:offline',aadObjectId:teams.approverId,tenantId:teams.tenantId}]});
    if (url==='https://slack.com/api/auth.test')return Response.json({ok:true,team_id:slack.teamId,bot_id:'BOFFLINE'});
    const body=JSON.parse(opts.body);
    if (url===messages || url.startsWith(messages+'/')) {
      const edit=opts.method==='PUT';
      const id=edit?body.id:String(1800000000000+history.length);
      assert.equal(url,edit?messages+'/'+id:messages);
      history.push({provider:'teams',id,card:body.attachments[0].content,edit});
      return Response.json({id});
    }
    if (['https://slack.com/api/chat.postMessage','https://slack.com/api/chat.update'].includes(url)) {
      const edit=url.endsWith('update');
      assert.equal(body.channel,edit?channel:slack.approverId);
      const id=edit?body.ts:'1797400000.'+String(history.length+1).padStart(6,'0');
      history.push({provider:'slack',id,card:body,edit});
      return Response.json({ok:true,ts:id,channel});
    }
    throw Error('unexpected network fixture');
  };
  const channels={slack:createSlack(slack,{fetcher,now}),teams:createTeams(teams,{fetcher,now})};
  function callback(provider,decision) {
    const {id,card}=history.findLast(m=>m.provider===provider && !m.edit);
    const time=Math.floor(now()/1000);
    if(provider==='slack') {
      const buttons=card.blocks.find(block=>block.type==='actions');
      const button=buttons.elements.find(b=>b.action_id==='poc_'+decision);
      const payload={type:'block_actions',team:{id:slack.teamId},api_app_id:slack.appId,user:{id:slack.approverId,team_id:slack.teamId},
        channel:{id:channel},container:{type:'message',channel_id:channel,message_ts:id,is_ephemeral:false},
        message:{ts:id,app_id:slack.appId,blocks:card.blocks},actions:[{...button,block_id:buttons.block_id}]};
      const body=new URLSearchParams({payload:JSON.stringify(payload)}).toString();
      const mac=createHmac('sha256',slack.signingSecret).update('v0:'+time+':'+body).digest('hex');
      return ['/slack/actions',{body,headers:{'content-type':'application/x-www-form-urlencoded','x-slack-request-timestamp':String(time),'x-slack-signature':'v0='+mac}}];
    }
    const encode=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
    const signed=encode({alg:'RS256',kid:signingKey.kid,typ:'JWT'})+'.'+encode({iss:issuer,aud:teams.appId,
      nbf:time-1,exp:time+900,serviceurl:teams.serviceUrl});
    const jwt=signed+'.'+sign('RSA-SHA256',Buffer.from(signed),privateKey).toString('base64url');
    const selected=card.actions.find(a=>a.verb===decision);
    const body=JSON.stringify({type:'invoke',name:'adaptiveCard/action',id:'local-invoke',channelId:'msteams',
      serviceUrl:teams.serviceUrl,replyToId:id,from:{aadObjectId:teams.approverId},recipient:{id:'28:'+teams.appId},
      conversation:{id:teams.conversationId,conversationType:'personal',tenantId:teams.tenantId},
      value:{trigger:'manual',action:{type:selected.type,verb:selected.verb,data:selected.data}}});
    return ['/api/messages',{body,headers:{'content-type':'application/json',authorization:'Bearer '+jwt}}];
  }
  return {channels,history,users,callback};
}
