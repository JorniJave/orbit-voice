const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const mode = process.argv[2] || 'start';
const testing = mode === 'check';
const c = structuredClone(require(testing ? './config.example.json' : './config.json'));
if(testing){
  c.guildId = '1'.repeat(18);
  c.clientId = '2'.repeat(18);
  c.language = process.argv[3];
  process.env.DISCORD_TOKEN = 'offline';
} else require('dotenv').config();
for(const key of ['guildId','clientId']) assert(typeof c[key]==='string' && /^\d{17,20}$/.test(c[key]),key);
assert(['en','ru'].includes(c.language),'language');
assert(/^#[0-9a-f]{6}$/i.test(c.color) && c.title?.trim(),'title / color');
assert(process.env.DISCORD_TOKEN,'DISCORD_TOKEN');
if(c.activityUrl) {
  assert(c.activityCommands.includes('play'),'activityCommands must include play');
  if(c.strictManagers) assert(c.settings.managerUserIds?.length,'managerUserIds');
  assert(/^https:\/\/.+\/$/.test(c.activityUrl),'activityUrl');
  assert(process.env.CLIENT_SECRET,'CLIENT_SECRET');
}
Object.assign(process.env,{
  CLIENT_ID:c.clientId,GUILD_ID:c.guildId,COMMAND_SCOPE:c.commandScope||'guild',
  PRIVILEGED_INTENTS:c.privilegedIntents?'1':'0',
  SPECIAL_GUILD_ID:c.activityUrl?c.guildId:'',
  PULSE_URL:c.activityUrl||'',DONATE_CHANNEL_ID:c.donateChannelId||'',
  DONATE_TICKET_URL:c.donateTicketUrl||'',VIDEO_URL:c.videoUrl||'',
});
for(const [key,id] of Object.entries(c.boards||{}))process.env['BOARD_'+key.toUpperCase()]=id;
const output=path.resolve(testing?'.check-'+c.language:'.runtime');
process.env.BOT_DATA=testing?path.join(output,'data'):path.resolve('data');
for(const key of Object.keys(c.settings||{}))assert(require('./settings.keys.json').includes(key),'settings.'+key);
globalThis.botConfig=c;
require('./build.cjs')(c, output);
if (mode==='register') require(path.join(output,'src/registerCommands'));
else {
  if(testing)process.env.BOT_DATA=fs.mkdtempSync(path.join(output,'db-'));
  const data=require(path.join(output,'src/db'));
  const guildId=c.guildId;
  const apply=()=>data.db.transaction(()=>{
    data.saveSettings(guildId,c.settings||{});
    for (const [level,id] of Object.entries(c.levelRoles||{})) {
      assert(Number.isInteger(+level)&&+level>0&&/^\d{17,20}$/.test(id),'levelRoles');
      data.setLevelRole(guildId,+level,id);
    }
    for(const item of c.generators||[]){
      assert(/^\d{17,20}$/.test(item.triggerChannelId),'triggerChannelId');
      const old=data.getGeneratorByTrigger(item.triggerChannelId);
      if(old) data.updateGenerator(old.id,item);
      else data.addGenerator({...item,guildId});
    }
    for(const type of c.ticketTypes||[]){
      if(data.getType(guildId,type.key)) data.updateType(guildId,type.key,type);
      else data.addType({...type,guildId});
    }
    for(const item of c.shop||[]){
      assert(Number.isFinite(item.price)&&item.price>0 && item.name,'shop price/name');
      const old=data.getShop(guildId).find(x=>x.name===item.name);
      if(!old)data.addShopItem({...item,guildId});
      else data.db.prepare('UPDATE shop_items SET price=?,kind=?,role_id=?,payload=? WHERE id=?')
        .run(item.price,item.kind,item.roleId||null,JSON.stringify(item.payload||{}),old.id);
    }
    for(const job of c.jobs||[]){
      const old=data.getJobs(guildId).find(x=>x.name===job.name);
      if(!old)data.addJob({...job,guildId});
      else data.db.prepare('UPDATE jobs SET min_pay=?,max_pay=?,cooldown_ms=? WHERE id=?')
        .run(job.minPay,job.maxPay,job.cooldownMs??3600000,old.id);
    }
    for(const rule of c.roleRules||[]){
      if(!data.getRules(guildId).some(x=>x.roleId===rule.roleId&&x.metric===rule.metric&&x.window===rule.window))
        data.addRoleRule({...rule,guildId});
      else data.db.prepare('UPDATE role_rules SET threshold=?,mode=? WHERE guild_id=? AND role_id=? AND metric=? AND window=?')
        .run(rule.threshold,rule.mode||'stack',guildId,rule.roleId,rule.metric,rule.window);
    }
    if(c.games){
      const {specs}=require(path.join(output,'activity/controls'));
      for(const [key,v] of Object.entries(c.games)){
        const [min,max]=specs[key].slice(1);
        assert(min===null?typeof v==='boolean':Number.isFinite(v)&&v>=min&&v<=max,key);
        data.db.prepare('INSERT OR REPLACE INTO eco_controls VALUES(?,?,?)').run(guildId,key,JSON.stringify(v));
      }
    }
  })();
  if(testing){
    if(c.generators)c.generators=[{triggerChannelId:'3'.repeat(18),mode:'private',template:{locked:true}}];
    if(c.ticketTypes)c.ticketTypes=[{key:'support',name:'Support',maxOpen:2}];
    apply();apply();
    if(c.generators)assert.equal(data.getGeneratorsByGuild(guildId).length,1);
    if(c.ticketTypes)assert.equal(data.getType(guildId,'support').maxOpen,2);
    if(c.shop){
      assert.equal(data.getShop(guildId).length,c.shop.length);
      assert.equal(data.getJobs(guildId).length,c.jobs.length);
      assert.equal(require(path.join(output,'src/casino/menu')).games.length,4);
      assert(fs.statSync(path.join(output,'activity/app.js')).size>100000);
    }
    const dir=path.join(output,'src/commands');
    const commands=fs.readdirSync(dir).filter(x=>x.endsWith('.js')).map(f=>require(path.join(dir,f)).data?.toJSON()).filter(Boolean);
    assert(commands.length>2);
    for(const cmd of commands) {
      assert(cmd.description.length<=100,cmd.name);
      if(c.language==='en') assert(!/[а-яё]/i.test(cmd.description),cmd.description);
    }
    console.log(c.language,commands.map(x=>x.name).join(' '));
    require('./verify.cjs')(data,output,c).then(()=>data.db.close()).catch(e=>{ console.error(e);process.exitCode=1; });
  } else {
    apply();
    require(path.join(output,'src/index'));
  }
}

