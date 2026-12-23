// Conservative local classification. Skip mail without a hiring event.
const rules = [
  [/not (?:been )?selected|not (?:be )?mov(?:e|ing) forward (?:with you|with your)|decided (?:not to|to proceed with other)|position has been filled|role has been filled|regret to inform|unsuccessful application/i,'Rejected',''],
  [/offer of employment|pleased to offer you|your offer letter/i,'Offer','Review offer'],
  [/assessment (?:is being reviewed|submitted|completed)|(?:thank you for (?:completing|submitting)|you (?:have )?(?:completed|submitted)) (?:your |the )?(?:technical )?(?:assessment|test)/i,'Under review',''],
  [/application (?:is )?on hold|incomplete (?:job )?application|complete your job application/i,'Incomplete','Finish application'],
  [/interview (?:is )?(?:confirmed|scheduled)|confirmed interview/i,'Interview','Attend interview'],
  [/interview invitation|invitation to interview|schedule (?:your |an |a )?(?:phone |video )?(?:interview|call)|interview invite|pick a time|your availability for (?:a|an) (?:call|interview)|complete your (?:ai )?interview/i,'Interview','Arrange or complete interview'],
  [/assessment (?:invite|invitation|reminder)|technical assessment|complete (?:our |your |the |an )?[^.]{0,50}assessment|coding challenge|coding test|online assessment/i,'Assessment','Complete assessment'],
  [/screening questions|voice screening|action requested.*application|please (?:reply|respond).{0,120}(?:availability|qualifications|authorization)/i,'Screening','Respond to screening request'],
  [/application (?:received|submitted|is complete)|thank you for applying|thanks for applying|received your application/i,'Applied','']
];

function deadline(text, received) {
  const match = text.match(/(?:no later than|deadline(?: is|:)?|due(?: by| on|:)?|by|until|scheduled for|confirmed for)\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? )?((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\b/i);
  const iso = text.match(/(?:due|by|until|deadline|scheduled for)[: ]+(\d{4}-\d\d-\d\d)\b/i);
  if (iso && Number.isFinite(Date.parse(iso[1])) && new Date(iso[1]).toISOString().startsWith(iso[1])) return iso[1];
  if (!match) return '';
  const year = match[2] || received.getUTCFullYear();
  const date = new Date(match[1] + ', ' + year + ' 12:00 UTC');
  if (!Number.isFinite(+date) || date.getUTCDate() !== Number(match[1].split(' ')[1])) return '';
  if (!match[2] && +date < +received - 180*86400000) date.setUTCFullYear(+year+1);
  return date.toISOString().slice(0,10);
}

export function parse(message, account, body = '') {
  const headers = message.payload.headers;
  const header = name => headers.find(h=>h.name.toLowerCase()===name.toLowerCase())?.value || '';
  const subject = header('Subject').replace(/^(re|fw|fwd):\s*/i,'').trim();
  if (/job alert|recommended jobs|jobs for you|just posted|unsubscribe from job|application experience|job digest/i.test(subject)) return;
  const sender = header('From').split('<')[0].replace(/["']/g,'').trim();
  const content = (subject+' '+(body || message.snippet || '')).replace(/&#39;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ');
  const rule = rules.find(([re])=>re.test(content));
  if (!rule) return;
  const [,status,action] = rule;
  const invite = subject.match(/^(?:Reminder: )?([A-Z][\w&.-]+) (.+?) Technical Assessment Invite/i);
  const pair = subject.match(/(?:for |about (?:the )?)([^:]+?) (?:role |position )?at ([^|(]+?)(?:\s*\(|$)/i);
  const company = (invite?.[1] || pair?.[2] || subject.match(/^([^:]{2,35}): /)?.[1]?.replace(/^Reminder$/i,'') ||
    subject.match(/assessment is being reviewed by (.+)/i)?.[1] ||
    content.match(/(?:applying to|position at|role at|application (?:to|at)) ([\w& -]+?)(?=[,.!]| for | position | role )/i)?.[1] ||
    sender.replace(/^.*? at /i,'').replace(/ (?:Recruiting|Careers|Screening)$/i,'') || 'Verify employer').trim();
  const role = (invite?.[2] || pair?.[1]?.replace(/^.*?(?:invitation for |about the |application for )/i,'') ||
    subject.match(/^.{1,35}: (.+?) Application\b/i)?.[1] ||
    content.match(/(?:applying for (?:the )?|application for (?:the )?|interest in the )(.{3,80}?) (?:role|position)\b/i)?.[1] ||
    subject).trim();
  const received = new Date(Number(message.internalDate));
  const due = action ? deadline(content,received) : '';
  const time = content.match(/\b\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:EST|EDT|ET)\b/i)?.[0];
  return { id:'gmail-'+message.threadId, company, role, status, action,
    due, interview: status==='Interview' ? [due,time].filter(Boolean).join(' ') || 'Check invitation' : '',
    assessment: status==='Assessment' ? 'Requested' : status==='Under review' ? 'Submitted' : '',
    updated:received.toISOString(),
    email:'https://mail.google.com/mail/u/?authuser='+encodeURIComponent(account)+'#all/'+message.id };
}

export function consolidate(rows) {
  const applications = new Map();
  for (const item of [...rows].sort((a,b)=>a.updated.localeCompare(b.updated))) {
    const row = {...item};
    const prev = applications.get(row.id);
    if (prev) {
      row.company = prev.company;
      row.role = prev.role;
      if (row.status===prev.status && row.action && !row.due) row.due = prev.due;
    } else {
      const matches = [...applications.values()].filter(old =>
        old.company.toLowerCase()===row.company.toLowerCase() &&
        (old.role.toLowerCase()===row.role.toLowerCase() ||
          (row.status==='Under review' && old.status==='Assessment' && /^your assessment is being reviewed/i.test(row.role))));
      if (matches.length===1 && !/verify employer|noreply|coderbyte/i.test(row.company)) {
        row.id = matches[0].id;
        row.role = matches[0].role;
      }
    }
    applications.set(row.id,row);
  }
  return [...applications.values()];
}
