// Produce a language-specific copy. Never translate user data or Discord IDs.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');

module.exports = function build(c, output) {
  const dictionary = require('./locales/' + c.language + '.json');
  const phrases = /[А-Яа-яЁё]+(?:[ \t,-]+[А-Яа-яЁё]+)*/g;
  function localize(raw, html=false) {
    return raw.replace(phrases, key => {
      const value = dictionary[key] ?? key;
      if (html) return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
      return value.replace(/[\\'"\x60$]/g, ch => '\\'+ch).replaceAll('\n','\\n');
    });
  }
  function compile(source) {
    let last = 0, out = '';
    for (const token of acorn.tokenizer(source,{ecmaVersion:'latest',sourceType:'module'})) {
      if (!['string','template'].includes(token.type.label)) continue;
      out += source.slice(last,token.start) + localize(source.slice(token.start,token.end));
      last = token.end;
    }
    return out + source.slice(last);
  }
  for (const dir of ['src','activity']) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir,{recursive:true})) {
      if (!/\.(js|html|json|css)$/.test(file) || /node_modules|package|test\.js|^app\.js/.test(file)) continue;
      const from = path.join(dir,file), to = path.join(output,from);
      fs.mkdirSync(path.dirname(to),{recursive:true});
      const raw = fs.readFileSync(from,'utf8');
      let text = file.endsWith('.html') ? localize(raw).replace('lang="ru"','lang="'+c.language+'"') :
        file.endsWith('.js') ? compile(raw) : raw;
      if (c.language === 'en') text = text.replaceAll('ru-RU','en-US');
      fs.writeFileSync(to,text);
    }
  }
  if (c.ticketTypes) {
    const {createCanvas}=require('@napi-rs/canvas');
    const labels={
      'boards/nabor':['Applications','Заявки'], 'boards/partners':['Partners','Партнёры'],
      'boards/support':['Support','Поддержка'], 'donate-banner':['Store','Магазин'],
      'nabor-banner':['Applications','Заявки'], 'tournament/tournament-banner':['Tournament','Турнир']
    };
    for (const [file,words] of Object.entries(labels)) {
      const dest=path.join(output,'assets',file+'.jpg');
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      const canvas=createCanvas(1200,360),ctx=canvas.getContext('2d');
      ctx.fillStyle='#0a1525';ctx.fillRect(0,0,1200,360);
      ctx.strokeStyle=c.color;ctx.lineWidth=7;
      for(let j=0;j<14;j++){
        ctx.beginPath();ctx.arc(1030,210,65+18*j,0,Math.PI*2);ctx.stroke();
      }
      ctx.fillStyle=c.color;ctx.font='bold 34px sans-serif';ctx.fillText(c.title,68,122,600);
      ctx.fillStyle='white';ctx.font='bold 74px sans-serif';ctx.fillText(words[Number(c.language==='ru')],65,222,650);
      fs.writeFileSync(dest,canvas.toBuffer('image/jpeg'));
    }
  }
  if (fs.existsSync('activity')) {
    fs.cpSync('assets',path.join(output,'assets'),{recursive:true});
    const {createCanvas,GlobalFonts} = require('@napi-rs/canvas');
    GlobalFonts.registerFromPath('assets/fonts/RussoOne-Regular.ttf','Display');
    for (const [file,w,h] of [['default-banner-base.png',960,540],['donate-banner.jpg',1200,400],['donate-banner-alt.jpg',1200,400]]) {
      const canvas=createCanvas(w,h), ctx=canvas.getContext('2d');
      const gradient=ctx.createLinearGradient(0,0,w,h);
      gradient.addColorStop(0,'#090d21');gradient.addColorStop(1,c.color);
      ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);
      ctx.strokeStyle='#ffffff35';ctx.lineWidth=2;
      for(let j=0;j<20;j++){
        ctx.beginPath();ctx.ellipse(w*.82,h*.44,75+j*18,45+j*8,j*.06,0,Math.PI*2);ctx.stroke();
      }
      if(file.endsWith('.jpg')){
        ctx.fillStyle='white';ctx.font='72px Display';ctx.fillText(c.title,64,185,w*.58);
        ctx.font='32px Display';ctx.fillText(c.language==='ru'?'МАГАЗИН РОЛЕЙ':'ROLE STORE',67,255);
      }
      fs.writeFileSync(path.join(output,'assets',file),canvas.toBuffer(file.endsWith('.jpg')?'image/jpeg':'image/png'));
    }
    require('esbuild').buildSync({entryPoints:[path.join(output,'activity/client.js')],bundle:true,
      outfile:path.join(output,'activity/app.js'),define:{DISCORD_APP_ID:JSON.stringify(c.clientId)}});
  }
};

