'use strict';
const el = id => document.getElementById(id);
const fields = ['company','role','status','action','due','assessment','interview'];
const statuses = Array.from(el('status').options, option => option.value);
const report = message => { el('notice').textContent = message; };
const dateET = new Intl.DateTimeFormat('sv-SE', { timeZone:'America/New_York' });
const key = job => JSON.stringify([job.company,job.role].map(v => v.trim().toLowerCase()));
let jobs = JSON.parse(localStorage.getItem('jobs') || '[]');
let editing = null;

function save(next) {
  localStorage.setItem('jobs', JSON.stringify(next));
  jobs = next;
  render();
}

function validate(row) {
  const clean = {};
  for (const field of [...fields,'id','updated','email']) {
    const value = row[field] ?? '';
    if (typeof value !== 'string') throw Error('Expected text in ' + field);
    clean[field] = value.trim();
  }
  if (!clean.id || !clean.company || !clean.role || !statuses.includes(clean.status) ||
      !/^\d{4}-\d\d-\d\dT.*Z$/.test(clean.updated) || !Number.isFinite(Date.parse(clean.updated)))
    throw Error('Missing ID, company, role, valid status or UTC update time.');
  if (clean.due && (!/^\d{4}-\d\d-\d\d$/.test(clean.due) ||
      new Date(clean.due).toISOString().slice(0,10) !== clean.due)) throw Error('Invalid due date.');
  if (clean.email && new URL(clean.email).origin !== 'https://mail.google.com')
    throw Error('Only Gmail links are supported.');
  return clean;
}

function merge(data) {
  if (editing) throw Error('Finish editing before syncing.');
  if (data?.version !== 1 || !Array.isArray(data.jobs)) throw Error('Invalid tracker file.');
  const next = jobs.slice();
  const deleted = new Set(JSON.parse(localStorage.getItem('removedJobIds') || '[]'));
  let changed = 0, conflicts = 0;
  for (const row of data.jobs.map(validate)) {
    if (deleted.has(row.id)) continue;
    let index = next.findIndex(job => job.id === row.id);
    if (index < 0) {
      const matches = next.filter(job => (!job.id || job.id.startsWith('manual-') || row.id.startsWith('manual-')) && key(job) === key(row));
      if (matches.length > 1) { conflicts++; continue; }
      if (matches.length) index = next.indexOf(matches[0]);
    }
    const old = next[index];
    if (old && row.id.startsWith('manual-') && old.id?.startsWith('gmail-')) continue;
    if (old && (!old.id || old.id.startsWith('manual-')) && Date.parse(old.updated) >= Date.parse(row.updated)) {
      next[index] = {...old, id:row.id, email:row.email};
      continue;
    }
    if (old && Date.parse(old.updated) >= Date.parse(row.updated)) continue;
    if (old && (!old.id || old.id.startsWith('manual-')) && old.status !== 'Applied' && old.status !== row.status) {
      conflicts++; continue;
    }
    if (old) next[index] = {...old,...row};
    else next.push(row);
    changed++;
  }
  save(next);
  report(changed + ' Gmail updates applied. ' + conflicts + ' ambiguous matches skipped.');
}

function reset() {
  editing = null;
  el('jobForm').reset();
  el('btn').textContent = 'Add Application';
}

function render() {
  const list = el('jobList');
  list.replaceChildren();
  el('sheetjsexport').disabled = !jobs.length;
  const today = dateET.format(new Date());
  const soon = dateET.format(new Date(Date.now()+48*3600000));
  for (const job of [...jobs].reverse()) {
    if (el('filterStatus').value !== 'All' && job.status !== el('filterStatus').value) continue;
    const tr = list.insertRow();
    for (const field of fields) {
      const cell = tr.insertCell();
      cell.textContent = job[field] || '—';
      if (field === 'due' && job.due && job.due <= soon && !['Rejected','Withdrawn'].includes(job.status)) {
        cell.className = 'urgent';
        cell.textContent += job.due < today ? ' · Past due' : ' · Due soon';
      }
      if (field === 'action' && job.email && /^https:\/\/mail\.google\.com\//.test(job.email)) {
        const link = document.createElement('a');
        link.href = job.email;
        link.rel = 'noopener noreferrer';
        link.target = '_blank';
        link.textContent = 'Open Gmail';
        cell.append(link);
      }
    }
    const actions = tr.insertCell();
    for (const name of ['Edit','Delete']) {
      const button = document.createElement('button');
      button.textContent = name;
      button.className = 'action-btn ' + name.toLowerCase();
      button.onclick = () => {
        if (name === 'Edit') {
          editing = job;
          for (const field of fields) el(field).value = job[field] || '';
          el('btn').textContent = 'Update job';
          el('company').focus();
        } else if (confirm('Delete this application and ignore future imports for its ID?')) {
          if (job.id) {
            const removed = JSON.parse(localStorage.getItem('removedJobIds') || '[]');
            localStorage.setItem('removedJobIds', JSON.stringify([...removed,job.id]));
          }
          if (editing === job) reset();
          save(jobs.filter(item => item !== job));
        }
      };
      actions.append(button);
    }
  }
}

el('jobForm').onsubmit = event => {
  event.preventDefault();
  const job = {...editing, updated:new Date().toISOString()};
  for (const field of fields) job[field] = el(field).value.trim();
  if (!job.company || !job.role) return;
  save(editing ? jobs.map(item => item === editing ? job : item) : [...jobs,job]);
  reset();
};
el('filterStatus').onchange = render;
el('sheetjsexport').onclick = () => {
  if (!window.XLSX) return report('Excel export needs the SheetJS library. Check your connection.');
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(jobs);
  XLSX.utils.book_append_sheet(book,sheet,'Applications');
  XLSX.writeFile(book,'jobs.xlsx');
};
el('import').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const raw = await file.text();
    merge(JSON.parse(raw));
  } catch (error) { report('Import failed. ' + error.message); }
  event.target.value = '';
};
render();

el('backup').onclick = () => {
  const rows = jobs.map((job,i) => ({
    ...job, id:job.id || 'manual-'+i+'-'+key(job),
    updated:job.updated || '1970-01-01T00:00:00Z'
  }));
  const url = URL.createObjectURL(new Blob([JSON.stringify({version:1,jobs:rows})],{type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'applications-private.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};

if (location.origin === 'http://127.0.0.1:4317') {
  el('local').hidden = false;
  let busy = false;
  async function request(path) {
    const response = await fetch('/'+path,{method:'POST',headers:{'X-Tracker':'1'}});
    if (!response.ok) throw Error(await response.text());
    return response;
  }
  async function sync() {
    if (busy || editing) return;
    busy = true;
    report('Checking job emails…');
    try {
      merge(await (await request('sync')).json());
      report(el('notice').textContent+' Checked '+new Date().toLocaleString());
    } catch(error) { report(error.message); }
    finally { busy=false; }
  }
  el('connect').onclick = async () => {
    try { location.assign(await (await request('connect')).text()); }
    catch(error) { report(error.message); }
  };
  el('disconnect').onclick = async () => {
    try { report(await (await request('disconnect')).text()); }
    catch(error) { report(error.message); }
  };
  el('refresh').onclick = sync;
  setInterval(sync, 15*60*1000);
  sync();
}
