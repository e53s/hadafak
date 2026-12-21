/* مزامنة بيانات هدفك مع Supabase (جدول user_state) */
(function(){
  var TABLE='user_state', timer=null, pulling=false, lastWarn=0, lastEmail='';
  var origSave=save;

  function realUser(){return !!_uid && _uid!=='guest'}

  // نغلّف save: يحفظ محلياً كالعادة ثم يرفع للسيرفر بعد لحظة
  save=function(){
    if(state) state.updatedAt=Date.now();
    var ok=origSave();
    if(ok && realUser()) schedulePush();
    return ok;
  };

  function warn(){
    if(Date.now()-lastWarn<30000) return;
    lastWarn=Date.now();
    try{ toast(state && state.lang==='ar'
      ? 'تعذّرت المزامنة، بياناتك محفوظة على جهازك وبترفع لاحقاً'
      : 'Sync failed. Your data is saved on this device and will upload later'); }catch(e){}
  }

  function schedulePush(){ clearTimeout(timer); timer=setTimeout(push,1500); }

  async function push(){
    clearTimeout(timer); timer=null;
    if(!realUser()) return;
    try{
      var r=await sb.from(TABLE).upsert({user_id:_uid,data:state,updated_at:new Date().toISOString()});
      if(r.error) throw r.error;
    }catch(e){ console.warn('sync push',e); warn(); }
  }

  function adopt(remote){
    state=migrate(remote);
    origSave();
    applyLang(); buildLangChips(); buildCurChips();
    _next=state.name?'home':'welcome';
    var a=document.querySelector('.screen.active');
    if(!a || a.id==='welcome' || a.id==='auth'){ if(_spDone&&_arDone) _go(); }
    else if(a.id==='home') renderHome();
    else if(a.id==='detail'){
      if(curId && state.goals.some(function(g){return g.id===curId})) renderDetail(true); else goHome();
    }
  }

  async function pull(){
    if(!realUser()||pulling) return;
    pulling=true;
    try{
      var r=await sb.from(TABLE).select('data,updated_at').eq('user_id',_uid).maybeSingle();
      if(r.error) throw r.error;
      var local=state, localEmpty=!local.goals.length && !local.name;
      var remote=r.data && r.data.data;
      if(remote && Array.isArray(remote.goals)){
        var rt=remote.updatedAt||0, lt=local.updatedAt||0;
        if(localEmpty || rt>lt) adopt(remote);
        else if(lt>rt) push();
      }else if(!localEmpty){
        push(); // أول مرة: نرفع اللي عند المستخدم على جهازه
      }
    }catch(e){ console.warn('sync pull',e); warn(); }
    finally{ pulling=false; }
  }

  // نسحب البيانات عند تسجيل الدخول أو فتح الموقع (بدون await داخل المستمع)
  sb.auth.onAuthStateChange(function(event,session){
    if(session && session.user && (event==='INITIAL_SESSION'||event==='SIGNED_IN')){
      lastEmail=(session.user.email||'').toLowerCase();setTimeout(function(){pull().then(ensureConsent)},0);
    }
  });

  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='hidden' && timer) push();
  });
  window.addEventListener('pagehide',function(){ if(timer) push(); });
  window.addEventListener('online',function(){ if(realUser()) push(); });

  // رابط سياسة الخصوصية في شاشة الدخول
  var w=document.querySelector('#auth .a-wrap');
  if(w){
    var p=document.createElement('p');
    p.className='switch-txt';
    p.innerHTML='<a class="link-inline" href="privacy.html" style="font-weight:500">سياسة الخصوصية · Privacy</a>';
    w.appendChild(p);
  }

  /* ===== موافقة الرسائل التسويقية ===== */
  var consentState=null, consentAsked=false;

  I18N.ar.consentTxt='أوافق أستقبل عروض وإعلانات من هدفك وشركائه على بريدي (اختياري)';
  I18N.en.consentTxt='I agree to receive offers and ads from Hadafak and its partners by email (optional)';
  I18N.ar.consentSet='أستقبل عروض وإعلانات من هدفك على بريدي';
  I18N.en.consentSet='Receive offers and ads from Hadafak by email';
  I18N.ar.consentT='تبي تستقبل عروض من هدفك؟';
  I18N.en.consentT='Want to receive offers from Hadafak?';
  I18N.ar.consentP='نرسل لك أحياناً نصائح وعروض وإعلانات من شركائنا على بريدك. ما نعطي إيميلك لأحد، وتقدر تغيّر رأيك بأي وقت من الإعدادات.';
  I18N.en.consentP='We occasionally email tips, offers and partner ads. We never give your email to anyone, and you can change your mind anytime in Settings.';
  I18N.ar.consentYes='نعم، أبي';  I18N.en.consentYes='Yes, please';
  I18N.ar.consentNo='لا، شكراً';  I18N.en.consentNo='No, thanks';
  I18N.ar.consentOn='تم تفعيل العروض';  I18N.en.consentOn='Offers turned on';
  I18N.ar.consentOff='تم إيقاف العروض'; I18N.en.consentOff='Offers turned off';
  I18N.ar.consentErr='تعذّر حفظ اختيارك، حاول مرة ثانية'; I18N.en.consentErr='Could not save your choice, try again';

  async function setConsent(val,source){
    if(!realUser()) return false;
    var now=new Date().toISOString();
    try{
      var r=await sb.from('marketing_consent').upsert({user_id:_uid,consent:val,source:source,consented_at:val?now:null,updated_at:now});
      if(r.error) throw r.error;
      consentState=val;
      sb.from('marketing_consent_log').insert({user_id:_uid,consent:val,source:source}).then(function(){});
      toast(val?T.consentOn:T.consentOff);
      return true;
    }catch(e){ console.warn('consent',e); toast(T.consentErr); return false; }
  }

  async function ensureConsent(){
    if(!realUser()) return;
    try{
      var r=await sb.from('marketing_consent').select('consent').eq('user_id',_uid).maybeSingle();
      if(r.error) throw r.error;
      if(r.data){ consentState=!!r.data.consent; return; }
      var pc=null; try{pc=localStorage.getItem('hadafak_pc')}catch(e){}
      if(pc && pc===lastEmail){
        var ok=await setConsent(true,'signup');
        if(ok){ try{localStorage.removeItem('hadafak_pc')}catch(e){} }
        return;
      }
      askConsentLater();
    }catch(e){ console.warn('ensureConsent',e); }
  }

  function askConsentLater(){
    if(consentAsked) return; consentAsked=true;
    var n=0, iv=setInterval(function(){
      var h=document.querySelector('#home.active');
      if(h && !document.querySelector('.sheet.open')){
        clearInterval(iv); setTimeout(function(){ if(!document.querySelector('.sheet.open')) openSheet('sheetConsent'); },1500);
      }else if(++n>40) clearInterval(iv);
    },500);
  }

  function injectConsentUI(){
    var st=document.createElement('style');
    st.textContent=`.cons{display:flex;align-items:flex-start;gap:12px;margin-top:16px;text-align:start;font-size:14px;color:var(--sage);cursor:pointer}
.cons input{-webkit-appearance:none;appearance:none;flex:0 0 22px;width:22px;height:22px;margin-top:2px;border:1.5px solid rgba(217,182,106,.6);border-radius:7px;background:rgba(4,19,15,.55) center/14px no-repeat;cursor:pointer}
.cons input:checked{background-color:#d9b66a;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2304130f' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12l5 5L20 7'/%3E%3C/svg%3E")}`;
    document.head.appendChild(st);

    // 1) خانة التسجيل (غير مفعّلة مسبقاً، واختيارية)
    var sendBtn=document.getElementById('suSendBtn');
    if(sendBtn){
      sendBtn.insertAdjacentHTML('beforebegin','<label class="cons"><input type="checkbox" id="suConsent"><span data-t="consentTxt"></span></label>');
      sendBtn.addEventListener('click',function(){
        try{
          var em=(document.getElementById('suEmail').value||'').trim().toLowerCase();
          if(document.getElementById('suConsent').checked && em) localStorage.setItem('hadafak_pc',em);
          else localStorage.removeItem('hadafak_pc');
        }catch(e){}
      });
    }

    // 2) نافذة السؤال للمستخدمين الحاليين
    document.body.insertAdjacentHTML('beforeend',
      '<div class="sheet center" id="sheetConsent"><div class="grab"></div><h3 data-t="consentT"></h3><p class="c-txt" data-t="consentP"></p>'+
      '<div class="d-actions two"><button type="button" class="btn-gold" id="consYes" data-t="consentYes"></button><button type="button" class="btn-line" id="consNo" data-t="consentNo"></button></div></div>');
    document.getElementById('consYes').addEventListener('click',function(){ closeSheets(); setConsent(true,'dialog'); });
    document.getElementById('consNo').addEventListener('click',function(){ closeSheets(); setConsent(false,'dialog'); });

    // 3) مفتاح الإعدادات
    var saveBtn=document.querySelector('#sheetSettings .btn-gold.full');
    if(saveBtn){
      saveBtn.insertAdjacentHTML('beforebegin','<label class="cons" id="setConsentRow"><input type="checkbox" id="setConsent"><span data-t="consentSet"></span></label>');
      var cb=document.getElementById('setConsent');
      cb.addEventListener('change',async function(){
        var want=cb.checked, ok=await setConsent(want,'settings');
        if(!ok) cb.checked=!want;
      });
    }
    var origOpen=openSettings;
    openSettings=function(){
      origOpen();
      var row=document.getElementById('setConsentRow'), c=document.getElementById('setConsent');
      if(row) row.style.display=realUser()?'':'none';
      if(c) c.checked=!!consentState;
    };
    applyLang();
  }

  sb.auth.onAuthStateChange(function(event){
    if(event==='SIGNED_OUT'){ consentState=null; consentAsked=false; }
  });

  injectConsentUI();

})();
