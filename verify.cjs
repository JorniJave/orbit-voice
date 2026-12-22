const assert=require('node:assert/strict');
const path=require('node:path');
module.exports=async function verify(data,output,c){
  const guildId=c.guildId;
  const from=file=>require(path.join(output,'src',file));
  if(c.generators){
    data.insertRoom({channelId:'a',guildId,type:'private',ownerIds:['owner']});
    data.updateRoomFlags('a',true,true);
    const room=data.getRoom('a');
    assert(room.locked && room.hidden);
    data.deleteRoomRecord('a');
    assert(!data.getRoom('a'));
  }
  if(c.ticketTypes){
    data.createTicket({channelId:'a',guildId,typeKey:'support',openerId:'member'});
    assert.equal(data.claimTicket('a','staff').claimedBy,'staff');
    data.closeTicket('a',{reason:'done',closedBy:'staff'});
    assert.equal(data.getOpenTickets(guildId).length,0);
    data.reopenTicket('a');
    assert.equal(data.getOpenTickets(guildId).length,1);
    const store=from('tournament/store');
    const t=store.createTournament({title:'Cup',guildId,teamSize:1,maxTeams:4,format:'1x1'});
    for(const name of ['A','B','C','D'])store.insertTeam({name,captainId:name,tournamentId:t.id,status:'accepted'});
    from('tournament/bracket').buildBracket(t.id);
    assert(store.listMatches(t.id).length>=3);
  }
  if(c.shop){
    const {Collection}=require('discord.js');
    const shop=from('shop/donateShop');
    const role={id:'4'.repeat(18),name:'Test role'};
    const user={id:'5'.repeat(18)};
    const cache=new Collection();
    const member={roles:{cache,add:async r=>cache.set(r.id,r)}};
    const guild={id:guildId,roles:{cache:new Collection([[role.id,role]]),fetch:async()=>role},members:{fetch:async()=>member}};
    const item=data.addShopItem({guildId,name:role.name,kind:'role',roleId:role.id,price:20,payload:{currency:'coins'}});
    const message=await shop.buildShopMessage(guild,user);
    assert(message.components.length);JSON.stringify(message.components);
    let response;
    const i={id:'test',guildId,guild,user,member,deferred:true,editReply:async x=>response=x};
    const account=data.ensureUser(guildId,user.id);
    account.balance=50;data.saveUser(account);
    await shop.purchaseItem(i,item.id,{days:0});
    assert(cache.has(role.id));assert.equal(data.ensureUser(guildId,user.id).balance,30);
    await shop.purchaseItem(i,item.id,{days:0});
    assert.equal(data.ensureUser(guildId,user.id).balance,30);
    await from('casino/menu').open(i);
    assert(response.files[0].attachment.length>1000);
    JSON.stringify(response.components);
  }
  console.log('Integration OK',c.language);
};
