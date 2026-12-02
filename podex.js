(() => {
"use strict";
const sheetLoads=[];
function loadSheet(sheet){
  if(!sheetLoads[sheet])sheetLoads[sheet]=new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=reject;
    image.src="collection-art/sheet-"+(sheet+1)+".png";
  }).catch(()=>{sheetLoads[sheet]=null;return null;});
  return sheetLoads[sheet];
}
// The painted sheet has separate gutters. Trim to the colored tile, not a fixed stride.
const paintedColumns=[[14,357],[373,716],[732,1075],[1092,1434]];
const paintedRows=[[14,355],[372,705],[722,1073]];
function spriteBounds(image,sheet,index){
  if(sheet===1){
    const [left,right]=paintedColumns[index%4], [top,bottom]=paintedRows[Math.floor(index/4)];
    return [left,top,right-left,bottom-top];
  }
  const width=Math.floor(image.width/2),height=Math.floor(image.height/2);
  return [(index%2)*width,Math.floor(index/2)*height,width,height];
}
function fillSilhouette(mask,width,height){
  const queue=new Int32Array(mask.length);
  let start=0,end=0;
  function visit(i){
    if(mask[i]!==0)return;
    mask[i]=2;queue[end++]=i;
  }
  for(let x=0;x<width;x++){visit(x);visit(mask.length-width+x);}
  for(let y=1;y<height-1;y++){visit(y*width);visit(y*width+width-1);}
  while(start<end){
    const i=queue[start++],x=i%width;
    if(x>0)visit(i-1);
    if(x<width-1)visit(i+1);
    if(i>=width)visit(i-width);
    if(i<mask.length-width)visit(i+width);
  }
}
async function draw(canvas,sheet,index,locked,placeholder){
  const target=canvas.getContext("2d");
  if(placeholder){
    target.fillStyle="#554960";target.beginPath();
    target.ellipse(128,141,65,59,0,0,Math.PI*2);
    target.ellipse(142,77,23,12,-.6,0,Math.PI*2);
    target.fill();return;
  }
  const image=await loadSheet(sheet);
  if(!image)return;
  const [x,y,width,height]=spriteBounds(image,sheet,index);
  const scratch=document.createElement("canvas");
  scratch.width=width;scratch.height=height;
  const ctx=scratch.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(image,x,y,width,height,0,0,width,height);
  const pixels=ctx.getImageData(0,0,width,height),d=pixels.data;
  const mask=new Uint8Array(width*height),painted=sheet===1;
  const background=[d[0],d[1],d[2]];
  let left=width,top=height,right=0,bottom=0;
  for(let yy=0;yy<height;yy++)for(let xx=0;xx<width;xx++){
    const i=yy*width+xx,p=i*4;
    const delta=painted?Math.hypot(d[p]-background[0],d[p+1]-background[1],d[p+2]-background[2]):0;
    const inside=painted?delta>22:d[p+3]>=100;
    if(inside){
      mask[i]=1;
      left=Math.min(left,xx);top=Math.min(top,yy);right=Math.max(right,xx+1);bottom=Math.max(bottom,yy+1);
    }
  }
  if(right<=left||bottom<=top)return;
  if(locked)fillSilhouette(mask,width,height);
  if(painted||locked){
    for(let i=0;i<mask.length;i++){
      const p=i*4;
      if(locked){
        d[p]=85;d[p+1]=73;d[p+2]=96;d[p+3]=mask[i]===2?0:255;
      }else if(!mask[i])d[p+3]=0;
    }
    ctx.putImageData(pixels,0,0);
  }
  const w=right-left,h=bottom-top,scale=185/Math.max(w,h);
  target.drawImage(scratch,left,top,w,h,(256-w*scale)/2,(256-h*scale)/2,w*scale,h*scale);
}

const cards=[
  {id:"basic",name:"기본 포동이",sheet:0,sprite:0,condition:"처음부터 보유"},
  {id:"umbrella",name:"우산 포동이",sheet:0,sprite:1,metric:"diaries",minimum:3,condition:"일기 3편 쓰기"},
  {id:"star",name:"별빛 포동이",sheet:0,sprite:2,metric:"run",minimum:3,condition:"하루 목표 3일 연속 달성"},
  {id:"shine",name:"샤인머스캣",sheet:0,sprite:3,metric:"boards",minimum:1,condition:"포도판 1장 완성"},
  {id:"snow",name:"눈사람 포동이",sheet:2,sprite:0,metric:"winter",minimum:5,condition:"12~2월에 하루 목표 누적 5일 달성"},
  {id:"aurora",name:"오로라 포동이",sheet:1,sprite:1,metric:"run",minimum:7,condition:"하루 목표 7일 연속 달성"},
  {id:"rabbit",name:"달토끼 포동이",sheet:1,sprite:2,metric:"diaries",minimum:10,condition:"일기 10편 쓰기"},
  {id:"ghost",name:"유령 포동이",sheet:2,sprite:1,metric:"perfectDays",minimum:1,condition:"하루 할 일 100% 완료"},
  {id:"jelly",name:"해파리 포동이",sheet:1,sprite:4,metric:"grapes",minimum:15,condition:"포도알 누적 15개 모으기"},
  {id:"pearl",name:"진주 포동이",sheet:1,sprite:5,metric:"grapes",minimum:25,condition:"포도알 누적 25개 모으기"},
  {id:"hanbok",name:"한복 포동이",sheet:2,sprite:2,metric:"diaries",minimum:15,condition:"일기 15편 쓰기"},
  {id:"kyoho",name:"거봉이",sheet:2,sprite:3,metric:"boards",minimum:3,condition:"포도판 3장 완성"},
  {id:"custom",name:"맞춤 포동이",placeholder:true,condition:"조건 확정 후 공개"},
  {id:"wild",name:"머루 친구",sheet:1,sprite:10,metric:"grapes",minimum:38,condition:"포도알 누적 38개 모으기"},
  {id:"pink",name:"분홍포도 친구",sheet:1,sprite:11,metric:"grapes",minimum:50,condition:"포도알 누적 50개 모으기"},
  {id:"secret",name:"??",placeholder:true,condition:"해금 조건은 비밀"}
];
const pageSize=4;
/* 프로필 그림으로 쓸 때: 카드 목록과 그리기 */
window.podexList=cards.filter(c=>!c.placeholder).map(c=>({id:c.id,name:c.name}));
window.podexDraw=function(canvas,id){const c=cards.find(x=>x.id===id);if(c&&!c.placeholder)draw(canvas,c.sheet,c.sprite,false,false);};
window.createPodex=function({getState,save,returnFocus}){
  const $=id=>document.getElementById(id);
  const book=$("podexBook"),intro=$("podexIntro"),reveal=$("podexReveal");
  const grid=$("podexGrid"),numbers=$("podexPages"),prev=$("podexPrev"),next=$("podexNext");
  const pageCount=Math.ceil(cards.length/pageSize);
  let page=0,account="",owned=new Set(["basic"]),queue=[],timer=0,showIntro=false;
  function art(card,locked){
    const holder=document.createElement("div");holder.className="art";
    const canvas=document.createElement("canvas");
    canvas.width=256;canvas.height=256;canvas.setAttribute("aria-hidden","true");holder.append(canvas);
    draw(canvas,card.sheet,card.sprite,locked,card.placeholder);
    return holder;
  }
  const buttons=Array.from({length:pageCount},(_,i)=>{
    const button=document.createElement("button");button.type="button";button.textContent=i+1;
    button.setAttribute("aria-label",(i+1)+"페이지");button.onclick=()=>render(i);numbers.append(button);return button;
  });
  function render(index){
    page=Math.min(pageCount-1,Math.max(0,index));
    grid.replaceChildren();
    for(const card of cards.slice(page*pageSize,(page+1)*pageSize)){
      const locked=!owned.has(card.id);
      const item=document.createElement("article"),heading=document.createElement("h3");
      heading.textContent=card.name;
      if(locked){
        const lock=document.createElement("img");lock.className="podex-lock";
        lock.src="collection-art/lock.svg";lock.alt="잠김";heading.append(lock);
      }
      const condition=document.createElement("small");condition.className="podex-condition";
      condition.textContent=card.condition;
      item.append(art(card,locked),heading,condition);
      grid.append(item);
    }
    $("podexCount").textContent=owned.size+" / "+cards.length+" 발견";
    $("podexProgress").value=owned.size;
    $("podexPageStatus").textContent=(page+1)+" / "+pageCount+" 페이지";
    prev.disabled=page===0;next.disabled=page===pageCount-1;
    buttons.forEach((b,i)=>i===page?b.setAttribute("aria-current","page"):b.removeAttribute("aria-current"));
  }
  function open(){if(!account)return;render(page);if(!book.open)book.showModal();}
  function schedule(delay=250){
    clearTimeout(timer);
    if(!account||(!showIntro&&!queue.length))return;
    timer=setTimeout(()=>{
      if(document.querySelector(".overlay:not([hidden]),.login:not([hidden]),.gallery:not([hidden]),dialog[open]"))return schedule(500);
      if(showIntro){
        showIntro=false;
        const state=getState();
        if(!state.podexIntroSeen){state.podexIntroSeen=true;save();}
        intro.showModal();
      }else{
        const card=queue.shift();
        $("podexRevealName").textContent=card.name;
        $("podexRevealArt").replaceChildren(art(card,false));
        reveal.showModal();
      }
    },delay);
  }
  function reset(){
    clearTimeout(timer);account="";owned=new Set(["basic"]);queue=[];showIntro=false;page=0;
    [book,intro,reveal].forEach(dialog=>{if(dialog.open)dialog.close();});
  }
  function refresh(user,metrics){
    if(user!==account){reset();account=user;}
    if(!user)return;
    const state=getState(),stored=new Set(Array.isArray(state.podexCards)?state.podexCards:[]);
    for(const card of cards){
      if(card.metric&&metrics[card.metric]>=card.minimum&&!stored.has(card.id)){stored.add(card.id);queue.push(card);}
    }
    owned=new Set(cards.filter(card=>card.id==="basic"||(!card.placeholder&&stored.has(card.id))).map(card=>card.id));
    if(stored.size!==(state.podexCards?.length||0)){state.podexCards=[...stored];save();}
    showIntro=!state.podexIntroSeen;
    if(book.open)render(page);
    schedule(2200);
  }
  prev.onclick=()=>render(page-1);next.onclick=()=>render(page+1);
  $("podexIntroOpen").onclick=()=>{intro.close();open();};
  book.addEventListener("close",()=>{returnFocus();schedule();});
  intro.addEventListener("close",()=>schedule());
  reveal.addEventListener("close",()=>schedule());
  return {open,refresh,reset};
};
})();
