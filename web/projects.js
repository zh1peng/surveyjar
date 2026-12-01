let projects=[],batches=[],projectDraft=null;
let activeProjectId=null, projectSource='', homeView='projects';
const pendingProjectCopies=new Set();
let projectWritePending=false;

function leaveProjectEditor(leave){
  if(projectWritePending)return;
  if(!pendingProjectCopies.size){
    projectDraft=null;
    return leave();
  }
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-label','项目尚未保存');
  dialog.innerHTML=`<form method="dialog">
    <p>项目尚未保存。现在离开，问卷副本会保留在「未归入项目」。</p>
    <div class="actions">
      <button value="stay" autofocus>继续编辑</button>
      <button value="leave">离开并保留副本</button>
    </div>
  </form>`;
  dialog.addEventListener('close',()=>{
    dialog.remove();
    if(dialog.returnValue!=='leave')return;
    pendingProjectCopies.clear();
    projectDraft=null;
    leave();
  });
  app.append(dialog);
  dialog.showModal();
}
function viewSwitch(){return `<div class="actions view-switch" aria-label="查看方式"><button data-action="project-view" aria-pressed="${homeView==='projects'}" class="${homeView==='projects'?'primary':''}">项目视图</button><button data-action="project-survey-view" aria-pressed="${homeView==='surveys'}" class="${homeView==='surveys'?'primary':''}">问卷视图</button></div>`;}
function surveyMembership(id){return projects.filter(p=>p.surveyIds.includes(id));}
function home(){
  window.scrollTo(0,0);
  if(activeProjectId!==null)return projectDetail(activeProjectId);
  if(homeView==='surveys')return surveyLibrary();
  app.innerHTML=heading('采集项目','选择项目管理问卷或开始采集。每份问卷单独一页，按项目顺序填写。',btn('＋ 创建项目','project-new','primary'))+viewSwitch()+
    `<div class="project-grid">${projects.map(p=>`<section class="panel project-card"><span class="tag">${p.surveyIds.length} 份问卷</span><h2>${esc(p.name)}</h2><p>${p.surveyIds.slice(0,4).map(id=>esc(surveys.find(s=>s.id===id)?.title||'已删除')).join('、')}${p.surveyIds.length>4?' 等':''}</p><div class="actions">${btn('进入项目','project-open:'+p.id,'primary')}${p.surveyIds.length?btn('开始填写','project-start:'+p.id):''}</div></section>`).join('')}</div>`+
    (!projects.length?'<div class="empty">创建项目后，可以添加新问卷或从其他项目导入。</div>':'')+
    `<div class="actions">${btn('查看未归入项目的问卷','project-unassigned')}</div>`;
}
function projectDetail(id){
  const p=projects.find(p=>p.id===id);
  if(!p){activeProjectId=null;return home();}
  app.innerHTML=heading(esc(p.name),'每份问卷单独一页，按下方顺序填写。',btn('返回项目','project-home')+btn('项目设置与顺序','project-edit:'+id)+(p.surveyIds.length?btn('开始填写','project-start:'+id,'primary'):''))+
    `<div class="panel"><div class="actions">${btn('＋ 新建问卷','new','primary')}${btn('从文件导入','import')}${btn('从其他项目导入','project-reuse:'+id)}</div></div>`+
    p.surveyIds.map((sid,i)=>{const s=surveys.find(s=>s.id===sid);return `<section class="panel qtop"><div><span class="tag">第 ${i+1} 页</span><h2>${esc(s?.title||'已删除的问卷')}</h2><p>${s?.questions.length||0} 个条目</p></div><div class="actions">${s?btn('编辑','edit:'+sid)+btn('导出','export:'+sid):''}${btn('从项目移除','project-remove:'+i)}</div></section>`;}).join('')+
    (!p.surveyIds.length?'<div class="empty">此项目暂无问卷，请新建或导入。</div>':'');
}
async function attachToActiveProject(ids){
  if(activeProjectId===null)return;
  const p=copy(projects.find(p=>p.id===activeProjectId));
  p.surveyIds=[...new Set([...p.surveyIds,...ids])];
  await api('projects','POST',p);
  await refresh();
}
function sourceSurveys(){
  const p=projects.find(p=>String(p.id)===projectSource);
  return projectSource==='unassigned'?surveys.filter(s=>!projects.some(p=>p.surveyIds.includes(s.id))):(p?.surveyIds||[]).map(id=>surveys.find(s=>s.id===id)).filter(Boolean);
}
async function copyIntoProjectDraft(id){
  const s=copy(surveys.find(s=>s.id===id));delete s.id;
  const saved=await api('surveys','POST',s);
  pendingProjectCopies.add(saved.id);
  projectDraft.surveyIds.push(saved.id);
  await refresh();
}
function batchProgress(b){return b.surveys.filter((s,i)=>responses.some(r=>r.batchId===b.id&&r.batchIndex===i&&r.status==='submitted')).length;}
function projectsPage(){
  app.innerHTML=heading('作答批次','查看进度并继续未完成的填写。',btn('返回项目','project-home'))+
    '<h2>被试作答批次</h2>'+batches.map(b=>{const n=batchProgress(b);return `<div class="panel qtop"><div><strong>${esc(b.participant)} · ${esc(b.projectName)}</strong><p>批次 ${b.id} · 已完成 ${n} / ${b.surveys.length}</p></div>${n<b.surveys.length?btn('继续本批次','batch-next:'+b.id,'primary'):'<span class="tag">已完成</span>'}</div>`}).join('');
}
function projectEditor(){
  const d=projectDraft;
  app.innerHTML=heading(d.id?'项目设置':'创建项目','每份问卷单独一页。已开始的批次保留原有顺序和内容。',btn('返回','project-return')+btn('保存项目','project-save','primary'))+
  `<div class="panel"><label class="field">项目名称<input id="project-name" value="${esc(d.name)}"></label></div><div class="panel"><h2>填写顺序</h2>${d.surveyIds.map((sid,i)=>`<div class="qtop project-item"><span>${i+1}. ${esc(surveys.find(s=>s.id===sid)?.title||'已删除')}${pendingProjectCopies.has(sid)?' <span class="tag">待加入</span>':''}</span><div class="actions"><button data-action="project-up:${i}" ${i===0?'disabled':''}>上移</button><button data-action="project-down:${i}" ${i===d.surveyIds.length-1?'disabled':''}>下移</button>${btn('移除','project-draft-remove:'+i)}</div></div>`).join('')||'<p>可先保存空项目，再新建问卷或从文件导入。</p>'}</div><div class="panel"><h2>从其他项目导入问卷</h2><p>复制所选问卷的题目和计分设置。修改副本不会影响来源项目，不复制答卷。</p><label class="field">来源项目<select id="project-source"><option value="">请选择来源项目</option>${projects.filter(p=>p.id!==d.id).map(p=>`<option value="${p.id}" ${String(p.id)===projectSource?'selected':''}>${esc(p.name)}</option>`).join('')}<option value="unassigned" ${projectSource==='unassigned'?'selected':''}>未归入项目</option></select></label>${sourceSurveys().map(s=>`<div class="qtop project-item"><span>${esc(s.title)} · ${s.questions.length} 个条目</span>${btn(projectSource==='unassigned'?'添加到项目':'复制问卷',(projectSource==='unassigned'?'project-attach:':'project-copy:')+s.id)}</div>`).join('')}</div>`;
}
function projectStart(id){
  const p=projects.find(x=>x.id===id);
  app.innerHTML=heading(esc(p.name),'填写被试编号后，依次完成项目中的问卷。',btn('返回项目','project-open:'+id))+`<div class="panel"><label class="field">被试编号<input id="batch-participant" placeholder="例如 S001"></label><p>${p.surveyIds.length} 份问卷 · 未完成时继续原批次，完成后再次开始建立新批次。</p>${btn('开始本次填写','batch-create:'+id,'primary')}</div>`;
}
async function continueBatch(id){
  await refresh();const b=batches.find(x=>x.id===id);
  if(!b)throw Error('未找到批次');
  const index=b.surveys.findIndex((s,i)=>!responses.some(r=>r.batchId===id&&r.batchIndex===i&&r.status==='submitted'));
  if(index<0){document.body.classList.add('answer-mode');window.scrollTo(0,0);app.innerHTML=`<div class="panel success"><span class="tag">全部完成</span><h1 style="margin-top:25px">感谢你的参与</h1><p>本次所有问卷已保存，请告知研究人员。</p>${btn('返回工作台','back')}</div>`;return;}
  const draft=responses.find(r=>r.batchId===id&&r.batchIndex===index&&r.status==='draft');
  run=draft?copy(draft):{survey_id:b.surveys[index].id,survey:copy(b.surveys[index]),answers:{},status:'draft',batchId:id,batchIndex:index,projectId:b.projectId,projectName:b.projectName,participant:b.participant};
  delete run.result;delete run.updated;filling();
}
function isBatchParticipantQuestion(q){
  return Boolean(run.batchId)&&q.type==='text'&&['编号','被试编号','受试者编号','参与者编号'].includes(q.title.replace(/[\s：:*＊]/g,''));
}
function syncBatchParticipant(){
  if(!run.batchId)return;
  const batch=batches.find(b=>b.id===run.batchId);
  if(batch)run.participant=batch.participant;
  run.survey.questions.filter(isBatchParticipantQuestion).forEach(q=>{run.answers[q.id]=run.participant;});
}
function participantFields(){
  if(run.preview)return '';
  if(run.batchId){const b=batches.find(x=>x.id===run.batchId);return `<div class="panel"><strong>${esc(run.projectName)} · 被试 ${esc(run.participant)}</strong><p>第 ${run.batchIndex+1} / ${b?.surveys.length||'?'} 份问卷 · 批次 ${run.batchId}</p></div>`;}
  return `<div class="panel"><label class="field">被试编号（必填）<span class="required">*</span><input required form="answer-form" data-participant value="${esc(run.participant||'')}" placeholder="例如 S001"></label></div>`;
}
app.addEventListener('input',e=>{if(e.target.id==='project-name')projectDraft.name=e.target.value;if(e.target.hasAttribute('data-participant')){run.participant=e.target.value;if(run.preview)return;localStorage.setItem('questionnaire-answer',JSON.stringify(run));clearTimeout(timer);timer=setTimeout(()=>queueSave().catch(err=>toast(err.message)),600);}});
app.addEventListener('change',e=>{if(e.target.id==='project-source'){projectSource=e.target.value;projectEditor();}});
app.addEventListener('click',async e=>{
  const a=e.target.closest('[data-action]')?.dataset.action;if(!a||!a.startsWith('project-')&&!a.startsWith('batch-'))return;
  const [action,value]=a.split(':');const id=Number(value);
  try{
    if(action==='project-home'||action==='project-view'){activeProjectId=null;homeView='projects';page='surveys';render();}
    if(action==='project-survey-view'){activeProjectId=null;homeView='surveys';surveyProjectFilter='';filter='';selectedSurveys.clear();page='surveys';render();}
    if(action==='project-open'){activeProjectId=id;page='surveys';render();}
    if(action==='project-unassigned'){activeProjectId=null;homeView='surveys';surveyProjectFilter='unassigned';filter='';surveyLibrary();}
    if(action==='project-return')leaveProjectEditor(()=>{page='surveys';render();});
    if(action==='project-new'){projectSource='';projectDraft={name:'',surveyIds:[]};projectEditor();}
    if(action==='project-edit'||action==='project-reuse'){activeProjectId=id;projectSource='';projectDraft=copy(projects.find(p=>p.id===id));projectEditor();}
    if(action==='project-copy'&&!projectWritePending){
      projectWritePending=true;
      try{
        await copyIntoProjectDraft(id);
        projectEditor();
        toast('问卷副本已创建。点击「保存项目」后，副本才会加入当前项目。');
      }finally{projectWritePending=false;}
    }
    if(action==='project-attach'){if(!projectDraft.surveyIds.includes(id))projectDraft.surveyIds.push(id);projectEditor();}
    if(action==='project-draft-remove'){
      pendingProjectCopies.delete(projectDraft.surveyIds[id]);
      projectDraft.surveyIds.splice(id,1);projectEditor();
    }
    if(action==='project-remove'){const p=copy(projects.find(p=>p.id===activeProjectId));p.surveyIds.splice(id,1);await api('projects','POST',p);await refresh();home();toast('已从项目移除，问卷仍可从未归入项目中找回');}
    if(action==='project-up'||action==='project-down'){const next=id+(action==='project-up'?-1:1),list=projectDraft.surveyIds;if(next>=0&&next<list.length)[list[id],list[next]]=[list[next],list[id]];projectEditor();}
    if(action==='project-save'&&!projectWritePending){
      projectWritePending=true;
      try{
        const saved=await api('projects','POST',projectDraft);
        pendingProjectCopies.clear();
        projectDraft.id=activeProjectId=saved.id;
        await refresh();
        projectDraft=null;page='surveys';render();toast('项目已保存');
      }finally{projectWritePending=false;}
    }
    if(action==='project-start')projectStart(id);
    if(action==='batch-create'){
      const participant=document.querySelector('#batch-participant').value.trim();
      const existing=batches.find(b=>b.projectId===id&&b.participant===participant&&batchProgress(b)<b.surveys.length);
      if(existing){await continueBatch(existing.id);toast('已继续该被试未完成的批次');return;}
      const button=e.target.closest('button');button.disabled=true;
      try{const b=await api('batches','POST',{projectId:id,participant});await continueBatch(b.id);}finally{button.disabled=false;}
    }
    if(action==='batch-next')await continueBatch(id);
  }catch(err){toast(err.message);}
});
