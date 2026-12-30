// Содержимое больших форм использует тот же нижний лист, возврат фокуса
// и навигацию клавиатурой, что и обычная запись.
export const esc=value=>String(value??'').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const button=(name,label,value='',style='btn-light outline',extra='')=>`<button type="button" class="${style}" data-panel="${esc(name)}" data-v="${esc(value)}" ${extra}>${esc(label)}</button>`;
export const option=(value,label,current)=>`<option value="${esc(value)}" ${current===value?'selected':''}>${esc(label)}</option>`;
export const field=(id,label,value='',type='text',extra='')=>`<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" type="${type}" value="${esc(value)}" ${extra}></div>`;
export const select=(id,label,options)=>`<div class="field"><label for="${id}">${esc(label)}</label><select id="${id}">${options}</select></div>`;
export const dateLabel=v=>v?.split('-').reverse().join('.')||'Дата неизвестна';
export const checked=(id,label,on=false,extra='')=>`<label class="check-line"><input id="${id}" type="checkbox" ${on?'checked':''} ${extra}><span>${esc(label)}</span></label>`;
// Наблюдаем только тот лист, который был показан при подписке. Поля
// для восстановления перечисляет сама форма. На соседний экран или
// в другой журнал значения не переносятся.
export function observePanel(p,signature,refresh,fields=[],status) {
  const version=p.version,stamp=signature();
  p.onJournal=()=>{
    if(!p.active(version)) return;
    if(stamp===signature()) {status?.();return;}
    const before=p.find('.panel-view'),top=before.scrollTop;
    const active=document.activeElement;
    const values=fields.map(id=>p.el(id)).filter(Boolean).map(el=>({
      id:el.id,value:el.value,focus:el===active,
      start:el.selectionStart,end:el.selectionEnd,direction:el.selectionDirection
    }));
    const expanded=Array.from(before.querySelectorAll('details'),node=>node.open);
    const button=active?.dataset?.panel,key=active?.dataset?.v;
    p.run(()=>{
      // p.show отрисовывает форму синхронно. Вложения подгружаются позже.
      const pending=refresh();
      if(!p.active()||p.version===version) return pending;
      const after=p.find('.panel-view');
      after.querySelectorAll('details').forEach((el,i)=>{if(i<expanded.length) el.open=expanded[i];});
      for (const item of values) {
        const el=p.el(item.id);
        if (!el) continue;
        el.value=item.value;
        if (item.focus) {
          el.focus({preventScroll:true});
          if (item.start!=null) el.setSelectionRange(item.start,item.end,item.direction);
        }
      }
      if(button) Array.from(after.querySelectorAll('[data-panel]')).find(el=>
        el.dataset.panel===button&&el.dataset.v===key)?.focus({preventScroll:true});
      p.say('Данные обновились');
      after.scrollTop=top;
      return pending;
    });
  };
}
export function makePanel(context) {
  const handles=new Set(),end=new AbortController();
  const p={...context,kind:'panel',title:'',body:'',version:0,
    get signal(){return end.signal;},
    find:css=>p.host.querySelector(css),
    el:id=>p.host.querySelector('#'+id),
    val:id=>p.el(id)?.value.trim()||'',
    active:version=>!end.signal.aborted && context.current() && (version===undefined||version===p.version),
    url(blob){
      if (!p.active()) return '';
      const url=URL.createObjectURL(blob);
      handles.add(url);
      return url;
    },
    revoke(){
      for (const handle of handles) URL.revokeObjectURL(handle);
      handles.clear();
    },
    dispose(){
      end.abort();p.revoke();p.cleanup?.();p.body='';
    },
    show(title,body,keep=false) {
      if (!p.active()) return;
      p.version++;p.title=title;p.body=body;p.fresh=!keep;
      context.redraw();
      return p.version;
    },
    error(text,id) {
      if (!p.active()) return;
      const feedback=p.el('panel-error');
      if (!feedback) return;
      const target=id && p.el(id);
      feedback.hidden=false;feedback.textContent=text;
      if (target) {
        target.setAttribute('aria-invalid','true');
        target.setAttribute('aria-describedby',feedback.id);
        (target.closest('.field')||target).after(feedback);
        target.focus({preventScroll:true});
      } else feedback.focus({preventScroll:true});
      feedback.scrollIntoView({block:'center'});
    },
    say(text) {
      const field=p.active()&&p.el('panel-status');
      if (field) field.textContent=text;
    },
    async run(fn,el) {
      const version=p.version;
      if (!p.active()||el?.disabled) return;
      if (el?.tagName==='BUTTON') {el.disabled=true;el.setAttribute('aria-busy','true');}
      try {await fn();}
      catch {if (p.active(version)) p.error('Действие не завершилось. Проверьте данные и повторите.');}
      finally {if (el?.tagName==='BUTTON') {el.disabled=false;el.removeAttribute('aria-busy');}}
    },
    mount(){
      p.host.innerHTML=`<div class="scrim" data-act="sheet-cancel"><div class="sheet panel-view" role="dialog" aria-modal="true" aria-labelledby="sh-title">
        <div class="grip"></div>
        <div class="panel-title"><h3 id="sh-title">${esc(p.title)}</h3><button class="link" type="button" data-act="sheet-cancel">Закрыть</button></div>
        <div class="small" role="status" id="panel-status"></div>
        <div id="panel-error" class="err" tabindex="-1" hidden role="alert"></div>
        ${p.body}
        </div></div>`;
      const root=p.find('.panel-view');
      root.addEventListener('click',e=>{
        const el=e.target.closest('button[data-panel]');
        if (!el) return;
        e.preventDefault();e.stopPropagation();
        p.run(()=>p.action?.(el.dataset.panel,el.dataset.v,el),el);
      });
      root.addEventListener('submit',e=>{
        e.preventDefault();e.stopPropagation();
        p.run(()=>p.submit?.(e.target,e.submitter),e.submitter);
      });
      root.addEventListener('change',e=>{e.stopPropagation();p.run(()=>p.change?.(e.target));});
      root.addEventListener('input',e=>{
        e.stopPropagation();
        if (e.target.getAttribute('aria-describedby')==='panel-error') {
          e.target.removeAttribute('aria-invalid');e.target.removeAttribute('aria-describedby');
          p.el('panel-error').hidden=true;
        }
        p.input?.(e.target);
      });
    }
  };
  return p;
}
