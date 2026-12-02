import {createFamilySessionClient} from '/abnehmen/zuhause/logout-client.js?v=20261202-assistent';

const {client, shared} = createFamilySessionClient({autoRefreshToken:true});
const chat = document.querySelector('#chat');
const form = document.querySelector('#composer');
const input = document.querySelector('#userInput');
const select = document.querySelector('#modelSelect');
const status = document.querySelector('#status');
const retry = document.querySelector('#retry');
const models = new Map([
  ['gemini-3.1-flash-lite','3.1 Flash-Lite'],
  ['gemini-3.8-flash','3.8 Flash'],
  ['gemini-3.1-pro-preview','3.1 Pro (Vorschau)'],
  ['gemini-4-carbon','4 Carbon']
]);
const greeting = 'Hallo! Ich bin dein persönlicher KI-Assistent mit Vorlesefunktion. Was möchtest du wissen?';
let actor = '', generation = 0, checking = false, verified = false;
let history = [], pending = null, speaker = null;

function sessionIdentity() {
  try {
    const current = JSON.parse(shared.storage.getItem(shared.storageKey));
    if (!current || shared.isRecovering(current) || !current.expires_at || current.expires_at * 1000 <= Date.now()) return '';
    const claims = JSON.parse(atob(current.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
    if (!claims.session_id || !claims.sub || claims.sub !== current.user.id) return '';
    return claims.sub + ':' + claims.session_id;
  } catch { return ''; }
}

function stopSpeech() {
  if (!speaker) return;
  speaker.textContent = '🔊 Vorlesen';
  speaker = null;
  window.speechSynthesis?.cancel();
}

function readAloud(button, text) {
  const stop = speaker === button;
  stopSpeech();
  if (stop) return;
  const words = text.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/https?:\/\/\S+|[*#_]/g,'').trim();
  const speech = new SpeechSynthesisUtterance(words);
  speech.lang = 'de-DE';
  speech.rate = 1.05;
  const finish = () => {
    if (speaker === button) { speaker = null; button.textContent = '🔊 Vorlesen'; }
  };
  speech.onend = finish;
  speech.onerror = finish;
  speaker = button;
  button.textContent = '⏹️ Stopp';
  window.speechSynthesis.speak(speech);
}

function safeLink(label, address) {
  try {
    const url = new URL(address);
    if (!['https:','http:'].includes(url.protocol)) return document.createTextNode(label);
    const a = document.createElement('a');
    a.href = url.href; a.textContent = label;
    a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  } catch { return document.createTextNode(label); }
}

function writeMessage(node, text, {speak=false,sources=[]}={}) {
  node.replaceChildren();
  const tokens = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)<>]{1,1500})\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    node.append(text.slice(end,match.index));
    if (match[2]) node.append(safeLink(match[1],match[2]));
    else {
      const emphasis = document.createElement(match[3]?'strong':'em');
      emphasis.textContent = match[3] || match[4];
      node.append(emphasis);
    }
    end = match.index + match[0].length;
  }
  node.append(text.slice(end));
  for (const source of sources) {
    if (typeof source?.url === 'string') node.append('\n',safeLink(source.title || source.url, source.url));
  }
  if (speak && window.speechSynthesis && window.SpeechSynthesisUtterance) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'speak-btn'; button.textContent = '🔊 Vorlesen';
    button.addEventListener('click',()=>readAloud(button,text));
    node.append(button);
  }
  chat.scrollTop = chat.scrollHeight;
}

function message(role,text,options) {
  const node = document.createElement('div');
  node.className = 'message ' + role;
  chat.append(node);
  writeMessage(node,text,options);
  return node;
}

function showChat(open) {
  document.querySelector('#access').hidden = open;
  for (const node of [chat,form,document.querySelector('#notice'),document.querySelector('#modelField')]) node.hidden = !open;
}

function lock(reason, canRetry=false) {
  generation++;
  actor = ''; verified = false; checking = false;
  pending?.abort(); pending = null;
  stopSpeech();
  history = []; input.value = ''; chat.replaceChildren(); select.replaceChildren();
  form.querySelector('button').disabled = false;
  status.textContent = reason; retry.hidden = !canRetry;
  showChat(false);
}

function savedModel() {
  try { return localStorage.getItem('assistantModel'); } catch { return ''; }
}
select.addEventListener('change',()=>{
  try { localStorage.setItem('assistantModel',select.value); } catch {}
});
const currentModel = value => value === 'gemini-4-argon' ? 'gemini-4-carbon' : value;

async function checkAccess(force=false) {
  const key = sessionIdentity();
  if (!key) { lock('Melde dich mit einem freigeschalteten Familienkonto an.'); return; }
  if (key !== actor) {
    lock('Der Familienzugang wird geprüft.');
    actor = key;
  } else if (checking || (verified && !force)) return;
  const turn = ++generation;
  checking = true;
  try {
    const [active,abilities] = await Promise.all([client.rpc('recipe_session_valid'),client.rpc('rg_app_capabilities')]);
    if (turn !== generation || sessionIdentity() !== key) return;
    if (active.error || abilities.error) throw Error();
    const caps = abilities.data;
    if (active.data !== true || !caps?.ai || caps.blocked || (caps.maintenance && !caps.maintenance_access)) {
      lock('Die KI ist für dieses Familienkonto derzeit nicht freigeschaltet.',true); return;
    }
    const allowed = new Set((caps.models?.gemini || []).map(currentModel));
    const choices = [...models].filter(([id])=>allowed.has(id));
    if (!choices.length) { lock('Für dieses Konto ist kein Gemini-Modell freigegeben.',true); return; }
    const previous = select.value || currentModel(savedModel());
    select.replaceChildren(...choices.map(([id,label])=>new Option(label,id)));
    if (choices.some(([id])=>id===previous)) select.value = previous;
    else if (allowed.has('gemini-3.8-flash')) select.value = 'gemini-3.8-flash';
    if (!verified) message('bot',greeting,{speak:true});
    verified = true; showChat(true);
  } catch {
    if (turn === generation) lock('Die Freigabe konnte nicht geprüft werden. Prüfe deine Verbindung und versuche es erneut.',true);
  } finally { if (turn === generation) checking = false; }
}

function recentHistory(messages) {
  const kept = [];
  let size = 0;
  for (const item of messages.slice(-12).reverse()) {
    const text = item.text.slice(0,5000);
    if (size + text.length > 16000) break;
    size += text.length;
    kept.unshift({role:item.role,text});
  }
  return kept;
}

form.addEventListener('submit',async event=>{
  event.preventDefault();
  const key = sessionIdentity(), question = input.value.trim(), model = select.value;
  if (!key || key !== actor) { await checkAccess(); return; }
  if (!verified || !question || !models.has(model) || pending) return;
  stopSpeech();
  const request = new AbortController();
  pending = request;
  const stillCurrent = () => pending === request && sessionIdentity() === key;
  form.querySelector('button').disabled = true;
  message('user',question);
  input.value = '';
  const output = message('bot','Sucht und denkt nach …');
  try {
    const {data,error} = await client.functions.invoke('recipes-ai',{
      body:{mode:'assistant',provider:'gemini',model,question,history:recentHistory(history),consent:true,webSearch:true},
      signal:request.signal,timeout:model==='gemini-4-carbon'?135000:55000
    });
    if (!stillCurrent()) return;
    if (error) {
      const response = error.context;
      const detail = await response?.json?.().catch(()=>null);
      if (!stillCurrent()) return;
      if (response?.status === 401) { lock('Die Anmeldung ist abgelaufen. Bitte erneut anmelden.'); return; }
      if (response?.status === 403) await checkAccess(true);
      throw Error(detail?.error || 'Die Anfrage ist fehlgeschlagen. Bitte versuche es erneut.');
    }
    if (typeof data?.answer !== 'string' || !data.answer.trim()) throw Error('Gemini hat keine Antwort geliefert.');
    history = recentHistory([...history,{role:'user',text:question},{role:'assistant',text:data.answer}]);
    writeMessage(output,data.answer,{speak:true,sources:Array.isArray(data.sources)?data.sources:[]});
  } catch (error) {
    if (stillCurrent()) output.textContent = error.message || 'Die Verbindung ist unterbrochen.';
  } finally {
    if (pending === request) {
      pending = null; form.querySelector('button').disabled = false;
      if (sessionIdentity() !== key) void checkAccess();
    }
  }
});

retry.addEventListener('click',()=>checkAccess(true));
window.addEventListener('storage',event=>{
  if (event.key === null || [shared.storageKey,shared.storageKey+':recovery',shared.storageKey+':signed-out'].includes(event.key)) void checkAccess();
});
window.addEventListener('ramona-signed-out',()=>checkAccess());
window.addEventListener('pagehide',()=>lock('Der Familienzugang wird geprüft.'));
window.addEventListener('pageshow',()=>checkAccess());
document.addEventListener('visibilitychange',()=>{if (!document.hidden) void checkAccess(true);});
client.auth.onAuthStateChange(()=>setTimeout(()=>checkAccess(),0));
client.auth.getSession().then(()=>checkAccess()).catch(()=>lock('Bitte erneut in der Familie anmelden.',true));
