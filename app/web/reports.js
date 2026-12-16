let reportSelection={projectId:'',participants:null,includeDrafts:false,basis:'snapshot'};
const responseProject=r=>String(r.projectId||'standalone');
function reportProjects(){
  const choices=new Map(projects.map(p=>[String(p.id),p.name]));
  for(const r of responses){
    if(!choices.has(responseProject(r)))choices.set(responseProject(r),r.projectName||'独立填写');
  }
  return choices;
}
function projectResponses(){
  return responses.filter(r=>responseProject(r)===reportSelection.projectId &&
    (reportSelection.includeDrafts||r.status==='submitted'));
}
function results(){
  const projectChoices=reportProjects();
  const scoped=projectResponses();
  const people=[...new Set(scoped.map(r=>r.participant||''))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  const selected=new Set(reportSelection.participants??people);
  const filtered=scoped.filter(r=>selected.has(r.participant||''));
  app.innerHTML=heading('收集结果与导出','先选择项目，再选择需要导出的被试。每批作答占一行。',
    btn('导入数据库','report-import')+btn('预览结果','report-preview')+btn('导出 CSV','report-export','primary'))+
  `<div class="panel"><div class="fields"><label class="field">项目${select({'':'请选择项目',...Object.fromEntries(projectChoices)},reportSelection.projectId,'data-report-key="projectId"')}</label>
  <label class="field">计分依据${select({snapshot:'作答时的计分规则',current:'当前反向与维度规则（保留原始分值）',current_scores:'当前完整计分规则（含选项分值）'},reportSelection.basis,'data-report-key="basis"')}</label>
  <label><input type="checkbox" data-report-key="includeDrafts" ${reportSelection.includeDrafts?'checked':''}> 包括草稿</label></div>
  <h2>被试</h2><div class="actions">${btn('全选','report-all')}${btn('清空','report-clear')}</div>
  <div class="report-surveys">${people.map(person=>`<label><input type="checkbox" data-report-person="${esc(person)}" ${selected.has(person)?'checked':''}> ${esc(person||'未填写编号')}</label>`).join('')||'当前范围没有作答'}</div></div>
  <div id="report-preview"></div><div class="panel table-wrap"><table><thead><tr><th>被试</th><th>项目／批次</th><th>问卷</th><th>状态</th><th>操作</th></tr></thead><tbody>${filtered.map(r=>`<tr><td>${esc(r.participant||'未填写编号')}</td><td>${esc(r.projectName||'单独填写')} / ${r.batchId||'—'}</td><td>${esc(r.survey.title)}</td><td>${r.status==='submitted'?'已提交':'草稿'}</td><td>${btn(r.status==='draft'?'继续填写':'查看详情',(r.status==='draft'?'resume:':'detail:')+r.id)} ${btn('删除','delresponse:'+r.id,'danger')}</td></tr>`).join('')||'<tr><td colspan="5">当前筛选条件下暂无答卷</td></tr>'}</tbody></table></div>`;
}
function renderReport(data){document.querySelector('#report-preview').innerHTML=`<div class="panel"><h2>宽表预览 · ${data.rows.length} 行</h2><div class="table-wrap report-table"><table><thead><tr>${data.headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${data.rows.slice(0,20).map(row=>`<tr>${row.map(v=>`<td>${esc(v??'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="hint">预览最多显示20行，导出包含全部筛选结果。</p>${data.warnings.map(w=>`<p class="hint">${esc(w)}</p>`).join('')}</div>`;}

app.addEventListener('change',e=>{
  const el=e.target;
  if(el.dataset.reportPerson!==undefined){
    const selected=new Set(reportSelection.participants??projectResponses().map(r=>r.participant||''));
    if(el.checked)selected.add(el.dataset.reportPerson);else selected.delete(el.dataset.reportPerson);
    reportSelection.participants=[...selected];
    results();
  }
  if(el.dataset.reportKey){
    reportSelection[el.dataset.reportKey]=el.type==='checkbox'?el.checked:el.value;
    if(el.dataset.reportKey==='projectId')reportSelection.participants=null;
    results();
  }
});
app.addEventListener('click',async e=>{
  const action=e.target.closest('[data-action]')?.dataset.action;
  if(!action?.startsWith('report-'))return;
  try{
    if(action==='report-import'){databaseImport();return;}
    if(action==='report-all'||action==='report-clear'){reportSelection.participants=action==='report-all'?null:[];results();return;}
    const scope={...reportSelection,participants:reportSelection.participants??[...new Set(projectResponses().map(r=>r.participant||''))]};
    if(!scope.projectId||!scope.participants.length)throw Error('请选择项目和至少一名被试');
    const data=await api('report','POST',scope);
    if(!document.querySelector('#report-preview'))return;
    renderReport(data);
    if(action==='report-export')download('项目问卷合并结果.csv',csvText([data.headers,...data.rows]),'text/csv');
  }catch(err){toast(err.message);}
});
function databaseImport(){
  app.innerHTML=heading('导入 SurveyJar 数据库','选择来源 SQLite 文件，再勾选需要合并的被试。',btn('返回收集结果','results'))+
    `<div class="panel"><label class="field">来源文件<input id="database-file" type="file" accept=".sqlite3,.sqlite,.db"></label>
    <div id="database-scope"></div></div>`;
  const fileInput=document.querySelector('#database-file');
  const scope=document.querySelector('#database-scope');
  fileInput.onchange=async()=>{
    scope.textContent='';
    const file=fileInput.files[0];
    if(!file)return;
    fileInput.disabled=true;
    try{
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(file);
      });
      const choices=await api('database-import','POST',{data});
      if(!choices.length){scope.textContent='这个数据库没有作答记录。';return;}
      scope.innerHTML=`<label class="field">来源项目<select id="database-project">${choices.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        <div id="database-people"></div><p class="hint">同名项目合并到本机项目。完全相同的整批作答会跳过，有差异的批次会另外保留。</p>`;
      const project=scope.querySelector('#database-project');
      const people=scope.querySelector('#database-people');
      const showPeople=()=>{
        const choice=choices.find(p=>String(p.id)===project.value);
        people.innerHTML=`<div class="report-surveys">${choice.people.map(([person,count])=>`<label><input type="checkbox" value="${esc(person)}"> ${esc(person||'未填写编号')}（${count} 份）</label>`).join('')}</div>
          <div class="actions"><button type="button" id="database-all">全选</button><button type="button" class="primary" id="database-merge">合并所选数据</button></div>`;
        people.querySelector('#database-all').onclick=()=>people.querySelectorAll('input').forEach(el=>el.checked=true);
        const merge=people.querySelector('#database-merge');
        merge.onclick=async()=>{
          const participants=[...people.querySelectorAll('input:checked')].map(el=>el.value);
          if(!participants.length){toast('请至少选择一名被试');return;}
          if(!confirm(`将合并「${choice.name}」的 ${participants.length} 名被试。继续吗？`))return;
          merge.disabled=project.disabled=fileInput.disabled=true;
          try{
            const result=await api('database-import','POST',{data,projectId:choice.id,participants});
            await refresh();
            reportSelection.projectId=String(result.projectId||'standalone');
            reportSelection.participants=null;
            if(scope.isConnected)results();
            toast(`导入 ${result.imported} 份，跳过 ${result.skipped} 份。已保存导入前备份。`);
          }catch(error){toast(error.message);}
          finally{merge.disabled=project.disabled=fileInput.disabled=false;}
        };
      };
      project.onchange=showPeople;
      showPeople();
    }catch(error){toast(error.message);}
    finally{fileInput.disabled=false;}
  };
}
