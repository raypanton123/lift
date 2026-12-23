/*
 * Shares today's sets with the glasses app, through a private online store.
 *
 * This phone stays the real record. What goes up: the plan (exercises, your
 * last sets and the cue for each), and the sets of recent sessions. History,
 * photos and body weight never leave the phone.
 *
 * `base` holds the last version of each record the store confirmed. Anything
 * that differs from it still has to be sent, so nothing else in the app needs
 * to report what it did, and logging works with no signal.
 */
(function(){
  // On this Mac, for testing, use the local store (~/Desktop/lift-sync, npm run local).
  var API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:5185' : 'https://lift-sync.pages.dev';
  // Kept apart from the training data, so the code never ends up in a backup file.
  var SKEY = 'vc-lift-sync';
  var Y = null, problem = '', inFlight = false, again = false, soon = null;
  try{ Y = JSON.parse(localStorage.getItem(SKEY)); }catch(e){}

  function keep(){
    if(Y) localStorage.setItem(SKEY, JSON.stringify(Y)); else localStorage.removeItem(SKEY);
  }
  function call(path, body){
    var stop = new AbortController(), t = setTimeout(function(){ stop.abort(); }, 12000);
    // No content-type: a plain request needs no permission check first.
    return fetch(API+path, { method:'POST', body:JSON.stringify(body||{}), signal:stop.signal })
      .then(function(r){
        if(r.status===401) throw new Error('code');
        if(!r.ok) throw new Error('server');
        return r.json();
      }).finally(function(){ clearTimeout(t); });
  }

  /* ---- what this phone would say ---- */
  function dateAgo(days){
    var d=new Date(); d.setDate(d.getDate()-days);
    return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2);
  }
  function plan(){
    return { v:1, next:nextDay().id, days:PROGRAM.map(function(d){
      return { id:d.id, name:d.name, focus:d.focus, ex:d.ex.map(function(e){
        var ks=keysFor(e.n), k=ks[ks.length-1];
        return { n:e.n, s:e.s, lo:e.lo, hi:e.hi, rest:e.rest,
          cue: k ? assess(e.n,e,k).next : 'Find a load you can take to '+e.lo+' reps with 2 left in the tank.',
          last: k ? setsOf(S.log[k],e.n).map(function(s){ return [s.w,s.r]; }) : [] };
      }) };
    }) };
  }
  function setBody(st){ return { w:st.w||0, r:st.r||0, done:!!st.done }; }
  function local(){
    var out={ plan:plan() }, from=dateAgo(2);
    Object.keys(S.draft).forEach(function(k){
      if(k.slice(0,10)<from) return;
      Object.keys(S.draft[k]).forEach(function(name){
        (S.draft[k][name]||[]).forEach(function(st,i){ if(st) out['r|'+k+'|'+name+'|'+i]=setBody(st); });
      });
    });
    // A finished session, so the glasses stop offering it.
    Object.keys(S.log).forEach(function(k){
      if(k.slice(0,10)>=from && k.indexOf('#')<0) out['s|'+k]={ finished:true };
    });
    return out;
  }
  function same(a,b){ return JSON.stringify(a)===JSON.stringify(b); }
  function toSend(){
    var now=local();
    return Object.keys(now).filter(function(id){
      // Once either side has finished a session it stays finished.
      if(id.slice(0,2)==='s|' && Y.base[id] && Y.base[id].finished) return false;
      return !same(now[id], Y.base[id]);
    }).map(function(id){ return { id:id, body:now[id] }; });
  }

  /* ---- taking in what the glasses did ---- */
  function takeSet(id, body, sentBody){
    var p=id.split('|'), k=p[1]+'|'+p[2], name=p[3], i=+p[4], known=Y.base[id];
    Y.base[id]=body;
    var day=dayById(p[2]);
    if(!day || !day.ex.some(function(e){ return e.n===name; }) || !(i>=0 && i<20)) return false;
    var draft=S.draft[k], here=draft && draft[name] && draft[name][i];
    if(here){
      // Changed on this phone since it was last sent: this phone's version goes up next.
      if(same(setBody(here), body) || !same(setBody(here), sentBody||known)) return false;
      draft[name][i]={ w:body.w, r:body.r, done:body.done };
      return true;
    }
    if(same(known, body) || same(sentBody, body)) return false;
    if(!draft && S.log[k]){
      // Ticked with no signal and arriving after the session was finished here.
      if(!body.done || !(body.w>0 && body.r>0)) return false;
      if(Y.logged[id] || (known && known.done)) return false;
      (S.log[k].sets[name]=S.log[k].sets[name]||[]).push({ w:body.w, r:body.r, done:true });
      Y.logged[id]=1;
      return true;
    }
    S.draft[k]=S.draft[k]||{}; S.draft[k][name]=S.draft[k][name]||[];
    S.draft[k][name][i]={ w:body.w, r:body.r, done:body.done };
    Y.glasses[k]=1;
    // Open on the workout the glasses are doing, unless one is under way here.
    if(p[1]===today() && !S.draft[key()]) S.day=p[2];
    return true;
  }

  /** Move a session into the log, as the Finish button does. Returns its slot. */
  function finish(k, rec){
    var clean={}, n=0;
    Object.keys(S.draft[k]||{}).forEach(function(name){
      var done=(S.draft[k][name]||[]).filter(function(st){ return st&&st.done&&st.w>0&&st.r>0; });
      if(done.length){ clean[name]=done; n+=done.length; }
    });
    if(!n) return null;
    var slot=k, i=2; while(S.log[slot]) slot=k+'#'+(i++);
    S.log[slot]={ day:k.slice(11), sets:clean, at:(rec&&rec.at)||new Date().toISOString() };
    if(rec && rec.mins>0 && rec.mins<=240) S.log[slot].mins=rec.mins;
    if(k.slice(0,10)===today()) delete S.sessionStart;
    // Any of these arriving again are already in the log.
    Object.keys(S.draft[k]).forEach(function(name){
      (S.draft[k][name]||[]).forEach(function(st,j){ if(st&&st.done) Y.logged['r|'+k+'|'+name+'|'+j]=1; });
    });
    delete S.draft[k]; delete Y.glasses[k];
    return slot;
  }

  function takeIn(reply, sent){
    var changed=false, slot=null;
    // Sets first: a session's sets and its finish can arrive together.
    reply.records.forEach(function(r){
      if(r.id.slice(0,2)==='r|' && takeSet(r.id, r.body, sent[r.id])) changed=true;
    });
    reply.records.forEach(function(r){
      if(r.id==='plan') Y.base.plan=r.body;
      if(r.id.slice(0,2)!=='s|') return;
      var already=Y.base[r.id] && Y.base[r.id].finished;
      Y.base[r.id]=r.body;
      if(already || !r.body.finished || sent[r.id]) return;
      var done=finish(r.id.slice(2), r.body);
      if(done){ slot=done; changed=true; }
    });
    // Left unfinished on the glasses on an earlier day. Save it rather than lose it.
    Object.keys(Y.glasses).forEach(function(k){
      if(k.slice(0,10)<today()){ if(finish(k)) changed=true; delete Y.glasses[k]; }
    });
    var old=dateAgo(35);
    ['base','logged'].forEach(function(part){ Object.keys(Y[part]).forEach(function(id){
      if(id!=='plan' && id.slice(2,12)<old) delete Y[part][id];
    }); });
    Y.cursor=reply.cursor; keep();
    if(changed){ rawSave(); redraw(); }
    if(slot && !document.hidden){ go('stats'); showSummary(slot); }
  }

  /** Never pull a box out from under someone typing in it. */
  var waiting=false;
  function redraw(){
    var a=document.activeElement;
    if(a && a.tagName==='INPUT'){
      if(!waiting){ waiting=true; a.addEventListener('blur', function(){ waiting=false; setTimeout(renderAll,50); }, { once:true }); }
      return;
    }
    renderAll();
  }

  function sync(){
    if(!Y) return;
    if(inFlight){ again=true; return; }
    inFlight=true; again=false;
    var mine=Y, sent={}, records=toSend().slice(0,200);
    records.forEach(function(r){ sent[r.id]=r.body; });
    call('/api/sync', { code:Y.code, cursor:Y.cursor, records:records }).then(function(reply){
      if(Y!==mine) return;
      problem=''; takeIn(reply, sent);
    }).catch(function(e){
      if(e.message==='code') problem='code';
      else problem = e.message==='server' ? 'server' : 'offline';
      if(!(e instanceof DOMException) && !/code|server|fetch|load|network/i.test(e.message)) console.error('Lift sync', e);
    }).then(function(){
      inFlight=false; renderSync();
      if(again) later();
    });
  }
  function later(){ clearTimeout(soon); soon=setTimeout(sync,500); }

  var rawSave=save;
  save=function(){ rawSave(); if(Y) later(); };

  /* ---- the card on the Stats page ---- */
  var arming=false;
  function renderSync(){
    var el=document.getElementById('synccard'); if(!el) return;
    if(!Y){
      el.innerHTML='<p class="tiny">See your sets on your G2 glasses and tick them off there. Your plan and recent sets go through '+
        'a private online store. Your history, weight and photos stay on this phone.</p>'+
        (problem?'<p class="tiny">'+(problem==='offline'?'No signal. Try again in a moment.':'That didn\'t work. Try again later.')+'</p>':'')+
        '<button class="save" id="syncon">Connect glasses</button>';
      return;
    }
    var state = problem==='offline' ? 'No signal. Sets are saved here and sent later.' :
      problem==='code' ? 'The store no longer knows this code. Disconnect, then connect again.' :
      problem==='server' ? 'The store isn\'t answering. Sets are saved here.' : 'Connected.';
    el.innerHTML='<p class="tiny">'+state+' Paste this code into Lift in the Even app, once. Keep it private: '+
      'it opens your recent sets.</p>'+
      '<p style="font-size:1.15rem;letter-spacing:.08em;user-select:all;-webkit-user-select:all"><b>'+
      Y.code.match(/.{1,4}/g).join(' ')+'</b></p>'+
      '<button class="save" id="synccopy">Copy code</button>'+
      '<button class="save idle" id="syncoff">'+(arming?'Tap again to disconnect and delete the online copy':'Disconnect')+'</button>';
  }
  document.getElementById('synccard').addEventListener('click', function(e){
    if(e.target.id==='syncon'){
      e.target.disabled=true;
      call('/api/connect').then(function(r){
        Y={ code:r.code, cursor:0, base:{}, logged:{}, glasses:{} }; problem=''; keep(); sync();
      }).catch(function(x){ problem = x.message==='server' ? 'server' : 'offline'; }).then(renderSync);
    }
    if(e.target.id==='synccopy'){
      var b=e.target;
      navigator.clipboard.writeText(Y.code).then(function(){ b.textContent='Copied'; },
        function(){ b.textContent='Hold the code to copy it'; });
    }
    if(e.target.id==='syncoff'){
      if(!arming){ arming=true; renderSync(); setTimeout(function(){ arming=false; renderSync(); },4000); return; }
      arming=false; e.target.disabled=true;
      call('/api/forget', { code:Y.code }).catch(function(x){ if(x.message!=='code') throw x; })
        .then(function(){ Y=null; problem=''; keep(); }, function(){ problem='offline'; }).then(renderSync);
    }
  });

  renderSync(); sync();
  var beat=0;
  setInterval(function(){
    beat++;
    if(document.hidden) return;
    // Often while the workout is open, so a tick on the glasses shows as you look.
    if(beat%6===0 || document.getElementById('p-work').classList.contains('on')) sync();
  },5000);
  document.addEventListener('visibilitychange', function(){ if(!document.hidden) sync(); });
  window.addEventListener('online', sync);
  window.liftSync={ now:sync, state:function(){ return Y; } };
})();
