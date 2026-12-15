import { requireThat, validKey } from './policy.mjs';

// This projection has no PR/report argument. Technical evidence stays in the
// signed candidate and the private agent comment, never in portal text fields.
export function portalRelease(candidate) {
  const count = candidate?.selected?.length;
  requireThat(Array.isArray(candidate?.selected) && count >= 1 && count <= 20 &&
    candidate.selected.every(validKey), 'OVERVIEW_SELECTION_INVALID');
  return {
    candidateSha: '반영 대상 확정',
    baseSha: '기준 확인 완료',
    report: `선택한 개선 사항 ${count}건의 개발과 내부 검토를 마쳤습니다.`,
    tests: '선택한 변경 사항의 전체 시험 통과'
  };
}

// Deliberately narrow Korean PoC input. Don't try to sanitize arbitrary Jira,
// developer or repository text. Only the planner's separately written brief fits.
const businessLine = value => typeof value === 'string' && value === value.trim() &&
  /[가-힣]/u.test(value) && /^[가-힣0-9 ,·.%]+$/u.test(value) && !/\d{7}|[.](?! |$)/u.test(value) &&
  !/(풀리퀘스트|풀리퀘|깃허브|깃헙|커밋|브랜치|코드|저장소|파일경로|비밀번호|인증키)/u.test(value.replaceAll(' ',''));

// Flattening a rich text field to strings must not hide a link, an inline card or media.
export function isPlainDocument(value) {
  const plainNode=node=>node && node.marks===undefined &&
    (!node.attrs || Object.keys(node.attrs).every(k=>k==='localId' && typeof node.attrs[k]==='string')) &&
    (node.type==='text' && typeof node.text==='string' ||
    node.type==='hardBreak' || ['doc','paragraph'].includes(node.type) && Array.isArray(node.content) && node.content.every(plainNode));
  return value?.type==='doc' && value.version===1 && plainNode(value);
}

export function checkPortalFields(fields, mapping) {
  const values=mapping.scopeFields.release;
  requireThat(!fields.attachment?.length && businessLine(fields.summary) &&
    Object.values(values).every(id=>typeof fields[id]==='string' || isPlainDocument(fields[id])), 'OVERVIEW_PLAIN_ONLY');
}

export function customerOverview(ticket, phase, policy, candidate) {
  const form = ticket?.scope?.form;
  const release = phase === 'release';
  requireThat((release && form?.kind === 'release') || (phase === 'development' && form?.kind === 'improvement'),
    'OVERVIEW_PHASE_INVALID');
  if (!release) {
    requireThat(policy.planApprovers?.length === 1 && ticket.customerPlan?.author === policy.planApprovers[0],
      'OVERVIEW_PLANNER_REQUIRED');
  }
  const source = release ? form.values.recoveryPlan : ticket.customerPlan?.text;
  const {title,summary,impact,schedule,recovery}=parseOverview(source,phase);
  if (!release) return {title, summary, impact, schedule};
  const portal = portalRelease(candidate);
  requireThat(Object.entries(portal).every(([field,value]) => form.values[field] === value), 'OVERVIEW_PORTAL_CHANGED');
  return {title, summary: `${summary} ${portal.report} ${portal.tests}`, impact: `${impact} 복구 · ${recovery}`, schedule};
}

export function parseOverview(source,phase) {
  requireThat(phase==='development' || phase==='release','OVERVIEW_PHASE_INVALID');
  const release=phase==='release';
  const labels = ['제목', '개요', '영향', '일정'];
  if (release) labels.push('복구');
  const lines = typeof source === 'string' ? source.replace(/\r?\n$/,'').split(/\r?\n/) : [];
  requireThat(lines.shift() === (release ? '고객 반영계획' : '고객 개발계획') && lines.length === labels.length,
    'OVERVIEW_FORMAT_REQUIRED');
  const parts = lines.map((line, i) => {
    const label = labels[i] + ' ';
    const value = line.slice(label.length);
    requireThat(line.startsWith(label) && value.length <= [70,240,160,100,160][i] && businessLine(value),
      'OVERVIEW_BUSINESS_TEXT_REQUIRED');
    return value;
  });
  const [title, summary, impact, schedule, recovery] = parts;
  return release?{title,summary,impact,schedule,recovery}:{title,summary,impact,schedule};
}

export function checkPrivateAccess(policy) {
  const login = policy.customerGithubLogin;
  const known = typeof login === 'string' && /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(login) && !login.includes('--');
  requireThat(policy.privateCode === true && policy.customerPortalOnlyVerified === true &&
    ((known && policy.customerHasNoGithubAccount !== true) || (login === undefined && policy.customerHasNoGithubAccount === true)),
    'PRIVATE_CODE_CUSTOMER_SETUP_REQUIRED');
}
