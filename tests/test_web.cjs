const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

test('survey view shows project membership for identical titles and unassigned questionnaires',()=>{
  const {context,app}=workspace();
  vm.runInContext(`
    surveys=[{id:1,title:'同名问卷',questions:[]},{id:2,title:'同名问卷',questions:[]},{id:3,title:'独立问卷',questions:[]}];
    projects=[{id:1,name:'SA',surveyIds:[1]},{id:2,name:'RDK_conf',surveyIds:[2]}];
    homeView='surveys';home();
  `,context);
  assert.ok(app.innerHTML.includes('<th>所属项目</th>'));
  assert.ok(app.innerHTML.includes('project-open:1'));
  assert.ok(app.innerHTML.includes('project-open:2'));
  assert.ok(app.innerHTML.includes('未归入项目'));
  assert.ok(app.innerHTML.includes('aria-pressed="true" class="primary">问卷视图'));
  vm.runInContext("surveyProjectFilter='2';home()",context);
  assert.ok(app.innerHTML.includes('fill:2'));
  assert.ok(!app.innerHTML.includes('fill:1'));
  vm.runInContext("homeView='projects';home()",context);
  assert.ok(app.innerHTML.includes('进入项目'));
  assert.ok(!app.innerHTML.includes('<table'));
});

test('home groups questionnaires by project and detail preserves page order', () => {
  const {context, app} = workspace();
  vm.runInContext(`
    surveys=[{id:1,title:'第一份',questions:[]},{id:2,title:'第二份',questions:[]}];
    projects=[{id:1,name:'项目A',surveyIds:[2,1]}];
    home();
  `, context);
  assert.ok(app.innerHTML.includes('项目A'));
  assert.ok(app.innerHTML.includes('2 份问卷'));
  assert.ok(!app.innerHTML.includes('data-action="edit:'));
  vm.runInContext('activeProjectId=1;home()', context);
  assert.ok(app.innerHTML.indexOf('第二份') < app.innerHTML.indexOf('第一份'));
  assert.ok(app.innerHTML.includes('第 2 页'));
});

test('reuse copies survey independently and preserves source order', async () => {
  const writes=[];
  const {context}=workspace({writes});
  await vm.runInContext(`
    surveys=[{id:1,title:'原件',questions:[{id:'q1',title:'原题'}]},{id:2,title:'另一个',questions:[]}];
    projects=[{id:1,name:'来源',surveyIds:[2,1]}];projectSource='1';
    projectDraft={name:'新项目',surveyIds:[]};
    api=async(url,method,payload)=>{writes.push(payload);return {id:3}};
    refresh=async()=>{};
    copyIntoProjectDraft(1);
  `,context);
  assert.equal(writes[0].id,undefined);
  writes[0].questions[0].title='副本改动';
  assert.equal(vm.runInContext('surveys[0].questions[0].title',context),'原题');
  assert.equal(vm.runInContext('projectDraft.surveyIds.join()',context),'3');
  assert.equal(vm.runInContext('sourceSurveys().map(s=>s.id).join()',context),'2,1');
});

test('copied survey is marked pending and kept if project settings are abandoned', async () => {
  let onClose;
  const dialog = {
    setAttribute() {}, showModal() {}, remove() {},
    addEventListener(type, callback) { onClose = callback; },
  };
  const {context, app, document} = workspace();
  document.createElement = () => dialog;
  app.append = () => {};
  const writes = [];
  context.saveSurvey = async (url, method, survey) => {
    writes.push(url);
    vm.runInContext('surveys.push({id:3,title:"原问卷",questions:[]})', context);
    return {id:3};
  };
  await vm.runInContext(`
    surveys=[{id:1,title:'原问卷',questions:[]}];
    projects=[{id:1,name:'来源',surveyIds:[1]},{id:2,name:'目标',surveyIds:[]}];
    projectDraft=copy(projects[1]);projectSource='1';
    api=saveSurvey;refresh=async()=>{};
    copyIntoProjectDraft(1);
  `, context);
  vm.runInContext('projectEditor();leaveProjectEditor(()=>{projectSource="unassigned"})', context);
  assert.match(app.innerHTML, /待加入/);
  assert.match(dialog.innerHTML, /离开并保留副本/);
  dialog.returnValue = 'stay';
  onClose();
  assert.equal(vm.runInContext('projectDraft.surveyIds.join()', context), '3');
  vm.runInContext('leaveProjectEditor(()=>{projectSource="unassigned"})', context);
  dialog.returnValue = 'leave';
  onClose();
  assert.equal(vm.runInContext('projectDraft', context), null);
  assert.equal(vm.runInContext('pendingProjectCopies.size', context), 0);
  assert.equal(vm.runInContext('sourceSurveys().map(s=>s.id).join()', context), '3');
  assert.deepEqual(writes, ['surveys']);
});

test('saving project settings associates the copy and clears the pending marker', async () => {
  const writes = [];
  const {context, app, listeners} = workspace({writes});
  vm.runInContext(`
    surveys=[{id:3,title:'问卷副本',questions:[]}];
    projects=[{id:2,name:'目标',surveyIds:[]}];
    projectDraft={id:2,name:'目标',surveyIds:[3]};
    pendingProjectCopies.add(3);
    api=async(url,method,payload)=>{
      writes.push(url);
      projects=[copy(payload)];
      return {id:2};
    };
    refresh=async()=>{};toast=()=>{};render=()=>home();
  `, context);
  const button = {dataset: {action: 'project-save'}};
  for (const click of listeners.click) await click({target: {closest: () => button}});
  assert.deepEqual(writes, ['projects']);
  assert.equal(vm.runInContext('projects[0].surveyIds.join()', context), '3');
  assert.equal(vm.runInContext('pendingProjectCopies.size', context), 0);
  assert.match(app.innerHTML, /问卷副本/);
  assert.doesNotMatch(app.innerHTML, /待加入/);
});

test('saving an existing project questionnaire only updates the questionnaire',async()=>{
  const writes=[];
  const {context,listeners}=workspace({writes,localStorage:{removeItem(){}}});
  vm.runInContext(`
    activeProjectId=7;projects=[{id:7,name:'旧名称',surveyIds:[1]}];
    edit={id:1,title:'修改后',questions:[{id:'q',type:'text',scoring:'none',title:'题目'}]};
    api=async(url,method,payload)=>{writes.push(url);return {id:1}};
    refresh=async()=>{};home=()=>{};toast=()=>{};
  `,context);
  const button={dataset:{action:'save'}};
  for(const click of listeners.click)await click({target:{closest:()=>button}});
  assert.deepEqual(writes,['surveys']);
});

test('retrying a partial project import saves only remaining questionnaires',async()=>{
  const {context,document}=workspace();
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/web/import.js'),'utf8'),context);
  const inputs=[0,1].map(index=>({dataset:{importIndex:String(index)},checked:true}));
  document.querySelectorAll=()=>inputs.filter(input=>input.checked);
  const writes=[];
  context.postSurvey=async(url,method,survey)=>{
    writes.push([url,survey.title]);
    if(writes.length===2)throw Error('保存中断');
    return {id:writes.length};
  };
  vm.runInContext(`
    activeProjectId=7;
    importBatch={surveys:['A','B'].map(title=>({title,questions:[{id:'q',type:'text',scoring:'none',title:'题目'}]}))};
    api=postSurvey;refresh=async()=>{};render=()=>{};toast=()=>{};
  `,context);
  const save=()=>vm.runInContext("importAction('save-import')",context);
  await assert.rejects(save,/保存中断/);
  await save();
  assert.deepEqual(writes,[
    ['projects/7/surveys','A'],['projects/7/surveys','B'],['projects/7/surveys','B'],
  ]);
});

function workspace(globals = {}) {
  const listeners = {};
  const app = {
    innerHTML: '',
    addEventListener(type, callback) { (listeners[type] ??= []).push(callback); },
  };
  const element = {style: {}, classList: {add() {}, remove() {}}, addEventListener() {}};
  const context = vm.createContext({
    document: {querySelector: s => s === '#app' ? app : element, querySelectorAll: () => [], body: element},
    window: {addEventListener() {}, scrollTo() {}},
    ...globals,
  });
  for (const name of ['app.js', 'projects.js', 'structure.js', 'scoring-ui.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/web', name), 'utf8'), context);
  }
  return {context, app, document: context.document, listeners};
}

test('JSON import rejects IDs that can inject HTML or selectors', () => {
  const {context} = workspace();
  for (const id of ['q"><img src=x onerror=alert(1)>', 'q" onclick="alert(1)', 'q 1', 123]) {
    context.survey = {title: '测试', questions: [{id, title: '文本', type: 'text', scoring: 'none'}]};
    assert.throws(() => vm.runInContext('validate(survey)', context), /题目 ID/);
  }
  context.survey = {title: '测试', questions: [{id: 'q_1-2', title: '文本', type: 'text', scoring: 'none'}]};
  assert.doesNotThrow(() => vm.runInContext('validate(survey)', context));
});

test('answer and substance renderers escape IDs before creating HTML', () => {
  const {context, app} = workspace();
  context.probe = 'q"><img src=x onerror=alert(1)>';
  vm.runInContext(`
    renderAnswerGroups=()=>{};
    progress=()=>{};
    run={survey:{title:'测试',questions:[{id:probe,title:'文本',type:'text'}]},answers:{}};
    filling();
  `, context);
  assert.ok(!app.innerHTML.includes('<img'));
  assert.ok(app.innerHTML.includes('&quot;&gt;&lt;img'));
  const html = vm.runInContext('substanceAnswer({id:probe})', context);
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&quot;&gt;&lt;img'));
});

test('clearing answers during the first save updates the created draft before exit', async () => {
  const writes = [];
  let finishFirst;
  let notifyStarted;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const {context} = workspace({
    localStorage: {removeItem() {}, setItem() {}},
    saveResponse: async (url, method, payload) => {
      writes.push(payload);
      if (writes.length === 1) {
        notifyStarted();
        await new Promise(resolve => { finishFirst = resolve; });
      }
      return {id: 1};
    },
  });
  const first = vm.runInContext(`
    api=saveResponse;
    run={survey_id:1,survey:{questions:[{id:'q1',type:'text',title:'备注'}]},answers:{q1:'待清空'}};
    queueSave();
  `, context);
  await started;
  const last = vm.runInContext("run.answers.q1=''; queueSave()", context);
  finishFirst();
  await Promise.all([first, last]);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].id, 1);
  assert.equal(writes[1].answers.q1, '');
});

test('untouched individual and batch forms do not create drafts', async () => {
  let writes = 0;
  const {context} = workspace({
    localStorage: {removeItem() {}},
    saveResponse: async () => { writes++; return {id: 1}; },
  });
  await vm.runInContext(`
    api=saveResponse;
    run={survey:{questions:[{id:'q1',type:'text',title:'备注'}]},answers:{}};
    queueSave();
  `, context);
  await vm.runInContext(`
    run={batchId:1,participant:'S001',survey:{questions:[{id:'q1',type:'text',title:'被试编号'}]},answers:{q1:'S001'}};
    queueSave();
  `, context);
  assert.equal(writes, 0);
});

test('preview checks answers without a participant ID or saving a response', async () => {
  const messages = [];
  const {context} = workspace({messages});
  context.document.getElementById = () => ({
    classList: {toggle() {}}, querySelector: () => ({hidden: true}),
  });
  await vm.runInContext(`
    toast=message=>messages.push(message);
    api=()=>{throw Error('预览不应保存答卷')};
    run={preview:true,survey:{questions:[{id:'q1',type:'text',required:true}]},answers:{q1:'已填写'}};
    submit({preventDefault(){}});
  `, context);
  assert.deepEqual(messages, ['预览检查通过，未保存答卷']);
  assert.equal(vm.runInContext('participantFields()', context), '');
});
