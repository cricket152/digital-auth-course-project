const byId = (id) => document.getElementById(id);
const requestButton = byId('client-request');
const connectButton = byId('client-connect');
const disconnectButton = byId('client-disconnect');
const negotiateButton = byId('client-negotiate');
const sendButton = byId('client-send');
const integrityButton = byId('client-integrity-test');
const revokedSelect = byId('local-revoked-select');
const revokedButton = byId('local-revoked-probe');
const revokedResult = byId('local-revoked-result');
const peerSelect = byId('chat-peer');
const messageInput = byId('local-message');
const messages = byId('local-messages');
const unavailable = byId('client-unavailable');
const certificateReview = byId('certificate-review');
const drafts = new Map();
const certificateLabels = { pending: '待审批', issued: '已签发', revoked: '已停用', expired: '已过期' };
const connectionLabels = { offline: '离线', connecting: '正在握手', online: '已持证上线', rejected: '接入被拒绝' };
const actionFeedback = {
  request: [byId('certificate-feedback'), '正在生成并提交证书申请…'],
  'probe-revoked': [byId('certificate-feedback'), '正在复核旧证书…'],
  connect: [byId('connection-feedback'), '正在连接聊天服务…'],
  disconnect: [byId('connection-feedback'), '正在断开连接…'],
  negotiate: [byId('chat-feedback'), '正在发起会话密钥协商…'],
  send: [byId('chat-feedback'), '正在发送加密消息…'],
  'test-integrity': [byId('chat-feedback'), '正在发送篡改测试包…'],
};
let current;
let busy = false;
let lastActionNotice;
let lastPeers = '';
let lastMessages = '';
let lastMessagePeer = '';
let lastRevoked = '';
let integritySent = '';
let composingFor = '';
let disconnectedPeer = '';

function displayName(name) {
  if (name === 'alice') return 'Alice';
  if (name === 'bob') return 'Bob';
  return name;
}

function notice(element, text = '', state = '') {
  if (element.textContent !== text) element.textContent = text;
  if (element.dataset.state !== state) element.dataset.state = state;
  element.hidden = !text;
}

function badge(element, label, state) {
  if (element.textContent !== label) element.textContent = label;
  element.dataset.state = state ?? '';
}

function fields(list, entries) {
  const visible = entries.filter(([, value]) => value !== null && value !== undefined && value !== '');
  const key = JSON.stringify(visible);
  if (list.dataset.values === key) return;
  list.dataset.values = key;
  list.replaceChildren(...visible.flatMap(([name, value]) => {
    const term = document.createElement('dt');
    term.textContent = name;
    const description = document.createElement('dd');
    description.textContent = value;
    return [term, description];
  }));
}

function renderMessages(username, history, peer, emptyText) {
  const visible = peer ? history.filter((message) => message.from === peer || message.to === peer) : history;
  const key = JSON.stringify([peer, visible.length ? visible : emptyText]);
  if (key === lastMessages) return;
  lastMessages = key;
  const scrollTop = messages.scrollTop;
  const follow = lastMessagePeer !== peer || messages.scrollHeight - scrollTop - messages.clientHeight < 32;
  lastMessagePeer = peer;
  const expanded = new Set([...messages.querySelectorAll('li details[open]')].map(
    (details) => details.parentElement.dataset.ciphertext,
  ));
  const rows = visible.map((message) => {
    const item = document.createElement('li');
    const own = message.from === username;
    item.classList.toggle('own', own);
    item.dataset.ciphertext = message.ciphertextPreview;
    const participant = document.createElement('span');
    participant.className = 'message-participant';
    const time = new Date(message.time).toLocaleTimeString('zh-CN', { hour12: false });
    participant.textContent = (own ? '发给 ' + displayName(message.to) : displayName(message.from)) + ' · ' + time;
    const body = document.createElement('span');
    body.textContent = message.text;
    const evidence = document.createElement('details');
    evidence.open = expanded.has(message.ciphertextPreview);
    const summary = document.createElement('summary');
    summary.textContent = '密文片段 · 序号 ' + message.sequence;
    const ciphertext = document.createElement('code');
    ciphertext.textContent = message.ciphertextPreview;
    evidence.append(summary, ciphertext);
    item.append(participant, body, evidence);
    return item;
  });
  if (!rows.length) {
    const empty = document.createElement('li');
    empty.className = 'local-empty-messages';
    empty.textContent = emptyText;
    rows.push(empty);
  }
  messages.replaceChildren(...rows);
  messages.scrollTop = follow ? messages.scrollHeight : scrollTop;
}

function renderRevoked(history, serviceAvailable) {
  byId('local-revoked-history').hidden = history.length === 0;
  const options = JSON.stringify(history);
  if (options !== lastRevoked) {
    const previous = revokedSelect.value;
    revokedSelect.replaceChildren(...history.map(({ id, serial }) => new Option(serial, id)));
    if (history.some(({ id }) => id === previous)) revokedSelect.value = previous;
    if (revokedSelect.value !== previous) notice(revokedResult);
    lastRevoked = options;
  }
  revokedSelect.disabled = busy || !serviceAvailable;
  revokedButton.disabled = busy || !serviceAvailable || !revokedSelect.value;
}

function render() {
  if (!current) return;
  const { username, pid, certificate, adminOrigin, serviceAvailable, peers, chat, revokedHistory = [] } = current;
  const title = displayName(username) + ' 客户端';
  byId('client-title').textContent = title;
  document.title = title + ' · 数字认证实验台';
  byId('client-process').textContent = '独立进程 PID ' + pid;
  byId('client-process-info').hidden = false;
  const hasAdminOrigin = /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(adminOrigin);
  if (hasAdminOrigin) {
    const adminLink = byId('open-admin');
    const evidenceLink = byId('open-evidence');
    const verifyLink = byId('open-verify');
    adminLink.href = adminOrigin + '/#admin';
    certificateReview.href = adminLink.href;
    evidenceLink.href = adminOrigin + '/#evidence';
    verifyLink.href = adminOrigin + '/#verify';
    adminLink.hidden = evidenceLink.hidden = verifyLink.hidden = false;
  }
  notice(unavailable, serviceAvailable ? '' : '暂时联系不到服务端。重启服务端后可重新持证连接。');

  const certificateStatus = certificate?.status;
  const needsReplacement = ['revoked', 'expired'].includes(certificateStatus);
  badge(byId('client-certificate-status'), certificateLabels[certificateStatus] ?? '未申请', certificateStatus);
  byId('client-certificate-details').hidden = !certificate;
  fields(byId('client-certificate-fields'), [
    ['申请编号', certificate?.id], ['序列号', certificate?.serial], ['SHA-256 指纹', certificate?.fingerprint],
    ['到期时间', certificate?.expires_at && new Date(certificate.expires_at).toLocaleString('zh-CN')],
  ]);
  const remaining = Date.parse(certificate?.expires_at) - Date.now();
  const expiresSoon = remaining > 0 && remaining <= 24 * 60 * 60 * 1000;
  notice(byId('certificate-help'), {
    pending: '申请已提交，等待管理员签发。',
    issued: expiresSoon ? '证书将在 24 小时内到期。' : '证书已签发，可以持证连接。',
    revoked: '这张证书已停用。请重新申请，获签后再持证连接。',
    expired: '这张证书已过期。请重新申请，获签后再持证连接。',
  }[certificateStatus] ?? '本客户端生成私钥并提交 CSR。');
  requestButton.textContent = needsReplacement ? '重新申请证书' : '生成 CSR 并申请';
  requestButton.disabled = busy || !serviceAvailable || certificateStatus === 'pending' || certificateStatus === 'issued';
  certificateReview.hidden = !hasAdminOrigin || !(needsReplacement || certificateStatus === 'pending');
  renderRevoked(revokedHistory, serviceAvailable);

  const phase = serviceAvailable ? chat?.phase ?? 'offline' : 'offline';
  const online = phase === 'online';
  badge(byId('connection-status'), connectionLabels[phase],
    { online: 'issued', connecting: 'pending', rejected: 'revoked' }[phase]);
  byId('connection-detail').textContent = chat?.detail || '等待持证连接。';
  connectButton.textContent = certificateStatus === 'revoked' ? '用旧证书重连验证' : '持证连接';
  connectButton.disabled = busy || !serviceAvailable || !['issued', 'revoked'].includes(certificateStatus) ||
    phase === 'online' || phase === 'connecting';
  disconnectButton.disabled = busy || !['online', 'connecting'].includes(phase);

  const availablePeers = online ? peers : [];
  const options = JSON.stringify([online, availablePeers]);
  if (options !== lastPeers) {
    const previous = peerSelect.value;
    const choices = availablePeers.map((user) => new Option(displayName(user), user));
    const prompt = choices.length ? '请选择收件人' : online ? '等待对方上线' : '等待持证连接';
    peerSelect.replaceChildren(new Option(prompt, ''), ...choices);
    if (availablePeers.includes(previous)) peerSelect.value = previous;
    else if (online && previous) disconnectedPeer = previous;
    lastPeers = options;
  }
  const peer = peerSelect.value;
  if (!online || peer) disconnectedPeer = '';
  let peerNotice = '';
  if (disconnectedPeer) {
    const presence = availablePeers.includes(disconnectedPeer) ? ' 已重新上线。' : ' 已离线。';
    const next = availablePeers.length ? '请重新选择收件人。' : '请等待对方重新上线。';
    const saved = drafts.has(disconnectedPeer) ? '发给该收件人的草稿已保留。' : '';
    peerNotice = displayName(disconnectedPeer) + presence + next + saved;
  }
  notice(byId('peer-feedback'), peerNotice);
  const sessions = chat?.secure ?? {};
  const session = Object.hasOwn(sessions, peer) ? sessions[peer] : undefined;
  const ready = online && session?.phase === 'ready';
  badge(byId('session-status'), ready ? 'AES-256-GCM 已启用' : session ? '正在协商' : '未协商',
    ready ? 'issued' : session ? 'pending' : '');
  byId('local-session-details').hidden = !session;
  fields(byId('local-session-fields'), [
    ['会话编号', session?.id], ['协商摘要 SHA-256', session?.transcript], ['对端证书指纹', session?.peerFingerprint],
    ['成功解密', session?.received], ['完整性拒绝', session?.rejected],
  ]);
  peerSelect.disabled = busy || !availablePeers.length;
  const canNegotiate = online && Boolean(peer) && !session;
  negotiateButton.disabled = busy || !canNegotiate;
  negotiateButton.classList.toggle('secondary', !canNegotiate);
  if (composingFor !== peer) {
    composingFor = peer;
    messageInput.value = drafts.get(peer) ?? '';
    byId('local-session-details').open = false;
  }
  messageInput.disabled = !ready;
  sendButton.disabled = busy || !ready;
  integrityButton.disabled = busy || !ready;
  const integrityMessage = session?.rejected
    ? '完整性校验已拒收 ' + session.rejected + ' 条消息。'
    : integritySent === session?.id ? '篡改测试包已发送，请在对端查看拒收结果。' : '';
  notice(byId('local-integrity-result'), integrityMessage);
  const emptyText = !online ? '持证连接后即可开始聊天。'
    : !availablePeers.length ? '请让另一端持证上线。'
    : !peer ? '选择在线收件人后即可协商会话。'
    : ready ? '会话已就绪，可以发送第一条消息。'
    : '完成会话密钥协商后可以发送消息。';
  renderMessages(username, chat?.messages ?? [], peer, emptyText);
}

async function api(route, body) {
  const options = { signal: AbortSignal.timeout(7000) };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch('/api/' + route, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '操作失败。');
  return data;
}

let refreshing;
function refresh() {
  if (refreshing) return refreshing;
  refreshing = api('state').then((state) => {
    current = state;
    render();
  }).catch(() => {
    if (current) {
      current = { ...current, serviceAvailable: false, chat: { ...current.chat, phase: 'offline', detail: '网页已失去客户端连接。' } };
      render();
    }
    notice(unavailable, '客户端进程未响应。请检查对应终端。');
  }).finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

async function perform(command, body = {}) {
  if (busy) return false;
  const [feedback, progress] = actionFeedback[command];
  if (lastActionNotice && lastActionNotice !== feedback) notice(lastActionNotice);
  lastActionNotice = feedback;
  busy = true;
  notice(feedback, progress, 'pending');
  render();
  let failure = '';
  try {
    return await api(command, body);
  } catch (error) {
    failure = error.message;
    return false;
  } finally {
    if (refreshing) await refreshing;
    await refresh();
    busy = false;
    render();
    notice(feedback, failure);
  }
}

requestButton.addEventListener('click', () => { void perform('request'); });
connectButton.addEventListener('click', () => { void perform('connect'); });
disconnectButton.addEventListener('click', () => { void perform('disconnect'); });
negotiateButton.addEventListener('click', () => { void perform('negotiate', { peer: peerSelect.value }); });
peerSelect.addEventListener('change', render);
messageInput.addEventListener('input', () => {
  if (!composingFor) return;
  if (messageInput.value) drafts.set(composingFor, messageInput.value);
  else drafts.delete(composingFor);
});
integrityButton.addEventListener('click', async () => {
  const sessionId = current?.chat?.secure?.[peerSelect.value]?.id;
  if (await perform('test-integrity', { peer: peerSelect.value })) {
    integritySent = sessionId;
    render();
  }
});
revokedSelect.addEventListener('change', () => notice(revokedResult));
revokedButton.addEventListener('click', async () => {
  notice(revokedResult);
  const data = await perform('probe-revoked', { id: revokedSelect.value });
  if (!data) return;
  const { status, code } = data.probe;
  const detail = status === 403 ? '旧证书接入被拒绝（HTTP 403）。'
    : status === 101 ? '旧证书意外通过了接入（HTTP 101）。'
    : status === null ? '旧证书连接失败（' + code + '）。' : '旧证书接入返回 HTTP ' + status + '。';
  notice(revokedResult, detail);
});
byId('local-send-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const peer = peerSelect.value;
  const text = messageInput.value;
  if (!(await perform('send', { peer, text }))) return;
  if (drafts.get(peer) === text) drafts.delete(peer);
  if (peerSelect.value !== peer) return;
  if (messageInput.value === text) messageInput.value = '';
  messageInput.focus();
});

void refresh();
setInterval(() => {
  if (!busy && document.visibilityState === 'visible') void refresh();
}, 900);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresh();
});
