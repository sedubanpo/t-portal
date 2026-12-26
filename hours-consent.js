// Shared by the teacher portal and S-LMS. The server alone decides which dates are due.
(function(root){
  'use strict';
  const url='https://asia-northeast3-fir-lms-prod.cloudfunctions.net/teacherHoursConsent';
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateLabel=date=>date.slice(0,4)+'년 '+Number(date.slice(5,7))+'월 '+Number(date.slice(8))+'일';
  const clock=s=>{
    const m=String(s||'').match(/^(오전|오후)?\s*(\d{1,2}):(\d\d)/);
    if(!m)return String(s||'');
    const h=m[1]?Number(m[2])%12+(m[1]==='오후'?12:0):Number(m[2]);
    return String(h).padStart(2,'0')+':'+m[3];
  };
  let active;
  function stop(){ active?.dispose(); active=null; }
  function start(options){
    stop();
    const {auth,uid,app}=options;
    let finish,allowed=false,stopped=false,busy=false,locked=false,day,notice='',reminded='',state,reporting=false,lastRead=0,controller;
    const ready=new Promise(resolve=>{finish=resolve;});
    let manualDate='', lastError=false;
    const current=()=>!stopped && auth.currentUser?.uid===uid;
    const host=document.createElement('div');
    host.id='sedu-hours-consent';
    const dom=host.attachShadow({mode:'open'});
    dom.innerHTML='<style>'+css+'</style><dialog aria-labelledby="title" aria-describedby="explain"></dialog>';
    document.body.append(host);
    const dialog=dom.querySelector('dialog');
    function show(html){
      dialog.innerHTML=html;
      if(!dialog.open) dialog.showModal();
      dialog.querySelector('h2')?.focus({preventScroll:true});
      dialog.scrollTop=0;
      options.onPrompt?.();
    }
    function allow(){
      locked=false;
      manualDate='';
      dialog.close();
      if(!allowed){allowed=true;finish(true);}
    }
    function footer(){
      return '<footer><button data-act="refresh">다시 조회</button><button data-act="logout">로그아웃</button></footer>';
    }
    function statusMessage(text){
      return text?'<div role="status">'+esc(text)+'</div>':'';
    }
    function render(){
      const overdue=state.days.filter(d=>d.blocked);
      const days=locked?overdue:state.days;
      const lessons=day.lessons.slice().sort((a,b)=>clock(a.start).localeCompare(clock(b.start),'ko'));
      const label=locked?'시수 동의가 필요합니다':day.date===state.today?'수업 시수를 확인해 주세요':'오늘까지 시수를 확인해 주세요';
      const info=locked?'미동의 수업일 '+days.length+'건을 확인하면 강사 포털과 S-LMS를 이용할 수 있습니다.':
        dateLabel(day.due)+' 0시부터 미동의 시 두 앱 이용이 제한됩니다.';
      const lines=lessons.map(l=>'<li><div><b>'+esc(l.student)+'</b><small>'+esc(l.type||l.status)+'</small></div><time>'+esc([clock(l.start),clock(l.end)].filter(Boolean).join('–'))+'</time><strong>'+Number(l.hours)+'H</strong></li>').join('');
      const selector=days.length>1?'<label>확인할 수업일<select id="date">'+days.map(d=>'<option value="'+esc(d.date)+'" '+(d.date===day.date?'selected':'')+'>'+esc(dateLabel(d.date))+'  ·  '+Number(d.total)+'H</option>').join('')+'</select></label>':'';
      const missing=options.onMissing?'<button type="button" class="missing" data-act="missing" aria-haspopup="dialog">시수표에 없는 학생 추가 요청</button>':'';
      const reportForm='<div class="issue">'+missing+'<label>오류가 있는 수업<select id="lesson">'+lessons.map(l=>'<option value="'+esc(l.id)+'">'+esc(l.student)+' · '+esc(clock(l.start))+' · '+Number(l.hours)+'H</option>').join('')+'</select></label>'+
        '<label>확인이 필요한 내용<textarea rows="3" maxlength="1000" placeholder="수업 시간이나 출결에서 다른 점을 적어 주세요."></textarea></label><small>신고가 접수되면 처리 중인 날짜는 이용 제한에서 제외됩니다.</small></div>'+
        '<div class="actions"><button data-act="back">돌아가기</button><button class="main" data-act="send">오류 신고 접수</button></div>';
      show('<header class="'+(locked?'late':'')+'"><div class="kicker"><i></i>'+esc(state.teacher)+' 선생님 · '+(locked?'이용 제한':'시수 확인')+'</div>'+
        '<h2 id="title" tabindex="-1">'+label+'</h2><p id="explain">'+esc(info)+'</p></header><main>'+statusMessage(notice)+selector+
        '<section><h3>'+(selector?'수업 내역':esc(dateLabel(day.date)))+'<span>'+lessons.length+'건</span><strong>'+Number(day.total)+'H</strong></h3><ul>'+lines+'</ul></section>'+
        (reporting?reportForm:'<p>선택한 날짜의 출결과 인정 시수에만 동의합니다. 수업일지 제출 상태는 바뀌지 않습니다.</p>'+
        '<div class="actions"><button data-act="report">시수 오류 신고</button><button class="main" data-act="sign">'+Number(day.total)+'H 시수 동의</button></div>')+
        '<div id="error" role="alert"></div>'+(!locked?'<button class="later" data-act="later">나중에 확인</button>':'')+'</main>'+footer());
    }
    async function request(input){
      const token=await auth.currentUser.getIdToken();
      if(!current())throw Error('auth');
      controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),14500);
      try{
        const res=await fetch(url,{method:'POST',cache:'no-store',signal:controller.signal,
          headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({app,...input})});
        const data=await res.json();
        if(!res.ok||data.success!==true)throw Error(data.code||'unavailable');
        if(!Array.isArray(data.days)||typeof data.blocked!=='boolean'||
          data.blocked!==data.days.some(d=>d.blocked===true))throw Error('unavailable');
        return data;
      }finally{clearTimeout(timer);}
    }
    function accept(data,preferred,manual){
      state=data;
      lastRead=Date.now();
      lastError=false;
      locked=data.blocked;
      const selected=data.days.find(d=>d.date===preferred && (!locked||d.blocked));
      if(locked || (manual && selected) || (!manual && data.days.length && reminded!==data.today)){
        day=selected||data.days.find(d=>d.blocked)||data.days[0];
        if(!locked)reminded=data.today;
        render();
      }else{
        allow();
        if(manual && !selected && !notice)notice='동의할 시수가 없습니다. 이미 동의했거나 출결 확인 중인 날짜입니다.';
        if(notice)options.onMessage?.(notice);
        notice='';
      }
    }
    async function check(input={action:'status'},auto=false){
      if(!current()||busy)return;
      if(auto && (reporting||document.hidden||Date.now()-lastRead<(dialog.open?15000:60000)))return;
      busy=true;
      if(auto && manualDate)input={...input,date:manualDate};
      const write=input.action!=='status';
      const previous=day;
      const manual=Boolean(input.date)&&!write;
      if(manual)manualDate=input.date;
      notice='';
      if(!auto)dialog.querySelectorAll('button,select,textarea').forEach(b=>{b.disabled=true;});
      try{
        let data=await request(input);
        if(!current())return;
        if(write){
          const signed=input.action==='sign';
          if((signed?data.signedDate:data.reportedDate)!==input.date)throw Error('changed');
          if(signed)options.onSigned?.(input.date,data.signedAt);
          else options.onReported?.(input.date);
          notice=dateLabel(input.date)+(signed?' 시수에 동의했습니다.':' 오류 신고가 접수되었습니다.');
          reporting=false;
          reminded=data.today;
        }
        if(auto && dialog.open && JSON.stringify(data)===JSON.stringify(state)){lastRead=Date.now();return;}
        accept(data,input.date||previous?.date,manual);
      } catch(e){
        if(!current())return;
        if(auto && allowed && !dialog.open)return; // keep the last verified session during a brief outage
        if(auto && state && dialog.open)return;
        if(auto && lastError)return;
        const changed=e.message==='changed';
        const message=changed?'출결이나 동의 상태가 변경되었습니다. 다시 조회한 뒤 확인해 주세요.':
          e.message==='identity'?'본인 강사 정보를 확인할 수 없습니다. 데스크에 계정 연결 확인을 요청해 주세요.':
          e.message==='access'||e.message==='auth'?'계정 권한과 로그인 상태를 확인해 주세요.':
          e.message==='testMode'?'강사 본인으로 로그인해 주세요.':
          write?'저장 결과를 확인하지 못했습니다. 다시 조회해 주세요.':'시수 조회가 지연되고 있습니다. 잠시 후 다시 시도해 주세요.';
        reporting=false;lastError=true;state=null;
        show('<main><h2 id="title" tabindex="-1">시수 확인</h2><p id="explain" role="alert">'+message+'</p><button data-act="refresh" class="main later">다시 조회</button>'+
          (allowed&&!locked?'<button data-act="later" class="later">돌아가기</button>':'')+'</main><footer><button data-act="logout">로그아웃</button></footer>');
      }finally{busy=false;}
    }
    dialog.addEventListener('close',()=>{if(!stopped && locked && !dialog.open)dialog.showModal();});
    dialog.addEventListener('cancel',e=>{e.preventDefault();if(!busy&&!locked&&state)allow();});
    dialog.addEventListener('change',e=>{
      if(e.target.id!=='date'||busy)return;
      const target=state.days.find(d=>d.date===e.target.value&&(!locked||d.blocked));
      if(target){day=target;reporting=false;notice='';render();}
    });
    dialog.addEventListener('click',async e=>{
      const action=e.target.closest('button')?.dataset.act;
      if(!action||busy)return;
      if(action==='logout'){options.onLogout();return;}
      if(action==='later'&&!locked && (state||allowed)){allow();return;}
      if(action==='refresh'){check();return;}
      if(action==='missing'&&reporting&&options.onMissing){
        // A missing lesson has no existing row ID. File a separate addition request,
        // then ask the server again. Only its status may release the gate.
        busy=true;
        const date=day.date;
        let sent=false;
        try{ sent=await options.onMissing(date,state.teacher); }
        catch{ if(current())dialog.querySelector('#error').textContent='강사 정보를 확인한 후 다시 조회해 주세요.'; }
        finally{busy=false;}
        if(!sent||!current())return;
        reporting=false;
        reminded=state.today;
        options.onReported?.(date);
        await check({action:'status'});
        if(current()){
          const message=dateLabel(date)+' 누락 학생 추가 요청이 접수되었습니다.';
          if(dialog.open)dialog.querySelector('#error')?.insertAdjacentHTML('beforebegin',statusMessage(message));
          else options.onMessage?.(message);
        }
        return;
      }
      if(action==='back'||action==='report'){reporting=action==='report';notice='';render();return;}
      const input={date:day.date,revision:day.revision};
      if(action==='sign')check({...input,action:'sign',confirmed:true});
      if(action==='send'){
        const reason=dialog.querySelector('textarea').value.trim();
        if(reason.length<2){dialog.querySelector('#error').textContent='오류 내용을 두 글자 이상 입력해 주세요.';return;}
        check({...input,action:'report',lessonId:dialog.querySelector('#lesson').value,reason});
      }
    });
    const wake=()=>check({action:'status'},true);
    const interval=setInterval(()=>{
      const kstDate=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
      if(state && kstDate>state.today)lastRead=0;
      if(dialog.open||Date.now()-lastRead>=300000)wake();
    },30000);
    root.addEventListener('focus',wake);
    document.addEventListener('visibilitychange',wake);
    const unsubscribe=auth.onAuthStateChanged?.(u=>{if(!stopped && u?.uid!==uid) stop();});
    active={
      pending:()=>!allowed||locked,
      review:date=>check({action:'status',date}),
      dispose(){
        options.onDispose?.();
        stopped=true;controller?.abort();unsubscribe?.();clearInterval(interval);
        root.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake);
        dialog.close();host.remove();finish(false);
      }
    };
    check();
    return ready;
  }
  root.SeduHoursConsent={start,stop,pending:()=>active?.pending()||false,review:date=>active?.review(date)};
  const css=`:host{all:initial;color-scheme:light}
*{box-sizing:border-box}
dialog{font:14px/1.55 -apple-system,BlinkMacSystemFont,'Pretendard','Noto Sans KR',sans-serif;color:#172c49;letter-spacing:-.02em;word-break:keep-all;overflow-wrap:anywhere;padding:0;margin:auto;width:min(470px,calc(100vw - 24px));max-width:none;max-height:92vh;max-height:92dvh;overflow:auto;border:0;border-radius:20px;box-shadow:0 24px 84px #0719314d;background:white;overscroll-behavior:contain}
dialog::backdrop{background:rgba(14,29,55,.56);backdrop-filter:blur(3px)}
header,main,footer{padding:20px 24px}header{padding-bottom:17px;background:#f0f6ff;border-bottom:1px solid #e1e9f5}
.kicker{color:#195fc1;font-weight:700;font-size:13px;display:flex;align-items:center;gap:7px}
i{display:inline-block;width:9px;height:9px;background:currentColor;border-radius:50%}
header.late{background:#fff7ea;border-color:#f7e6cd}.late .kicker{color:#975000}
h2{font-size:22px;line-height:1.32;margin:8px 0 6px;letter-spacing:-.04em;outline:0}
p{margin:0;color:#475c76}main{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
label{display:grid;gap:6px;font-weight:650;font-size:13px}
select,textarea,button{font:inherit;color:inherit;border:1px solid #cfdaea;background:white;border-radius:10px;margin:0;width:100%;min-width:0}
select,textarea{padding:10px;font-size:16px;line-height:1.5;max-width:100%;font-weight:500}textarea{resize:vertical}
section{border:1px solid #dde5f0;border-radius:12px;overflow:hidden}
h3,li,.actions,footer{display:flex;align-items:center;gap:10px}
h3,li{padding:11px 14px}h3{margin:0;background:#f6f9ff;font-size:15px}h3 span,small,time{font-size:13px;color:#50627a;font-weight:500}
h3 strong,li strong{color:#1a56b2;margin-left:auto;font-variant-numeric:tabular-nums;white-space:nowrap}
h3 strong{font-size:18px}ul{padding:0;margin:0;list-style:none}
li{border-top:1px solid #e8edf5;display:grid;grid-template-columns:1fr auto auto}li strong{min-width:42px;text-align:right}
small{display:block}time{font-variant-numeric:tabular-nums}
button{font-weight:700;cursor:pointer;min-height:44px;padding:9px 10px;flex:1;white-space:normal}button:hover{background:#f3f7fc}
button.main{background:#165aca;border-color:#165aca;color:white;flex:1.35}button.main:hover{background:#0e479f}
:is(button,select,textarea):focus-visible{outline:3px solid #4082e6;outline-offset:2px}button:disabled{opacity:.65;cursor:wait}
footer{border-top:1px solid #e6ebf3;padding:6px 16px;justify-content:space-between}
footer button{width:auto;flex:0 0 auto;color:#53657e;font-weight:550;border:0;font-size:13px}.later{display:block}
.issue{display:grid;gap:12px}.issue .missing{color:#184c99;background:#eef5ff;border-color:#bad2f8;font-weight:700}#error:empty{display:none}#error{color:#ab3030}
[role=status]{padding:10px 14px;color:#126054;background:#edfaf5;border-radius:9px}
@media(max-width:410px){header,main{padding:16px}h2{font-size:20px}li,h3{padding:10px;gap:6px}li time{font-size:12px}li strong{min-width:34px}.actions{gap:6px}.actions button{padding:9px 4px}h3{flex-wrap:wrap;font-size:14px}h3 strong{font-size:16px}}
@media(max-width:340px){.actions{flex-direction:column-reverse}header,main{padding:12px 14px}main{gap:10px}li time{grid-row:2;grid-column:1/3}li strong{grid-column:2}li{grid-template-columns:1fr auto}}`;
})(window);
