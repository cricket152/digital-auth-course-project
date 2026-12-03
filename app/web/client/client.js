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
const conversationHeading = byId('private-chat-heading');
const groupNameInput = byId('group-name');
const groupPicker = byId('group-member-picker');
const groupCreate = byId('group-create');
const groupManage = byId('group-manage');
const groupHint = byId('group-manage-hint');
const groupMemberList = byId('group-member-list');
const groupFeedback = byId('group-feedback');
const groupLeave = byId('group-leave');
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
  'group-create': [groupFeedback, '正在创建群聊…'],
  'group-members': [groupFeedback, '正在更新群成员…'],
  'group-leave': [groupFeedback, '正在退出群聊…'],
};
let current;
let busy = false;
let lastActionNotice;
let lastPeers = '';
let lastMessages = '';
let lastMessagePeer = '';
let lastRevoked = '';
let lastGroupPicker = '';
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
  const groupId = peer.startsWith('group:') ? peer.slice('group:'.length) : '';
  // 群消息只出现在群会话里：接收端的 to 是本人账号，不排除会串到一对一会话。
  const visible = !peer ? history
    : groupId ? history.filter((message) => message.group?.id === groupId)
      : history.filter((message) => !message.group && (message.from === peer || message.to === peer));
  const key = JSON.stringify([peer, visible.length ? visible : emptyText]);
  if (key === lastMessages) return;
  const sameConversation = lastMessages !== '' && lastMessagePeer === peer;
  lastMessages = key;
  const scrollTop = messages.scrollTop;
  const follow = lastMessagePeer !== peer || messages.scrollHeight - scrollTop - messages.clientHeight < 32;
  lastMessagePeer = peer;
  const rendered = new Map([...messages.querySelectorAll('li[data-ciphertext]')].map(
    (item) => [item.dataset.ciphertext, item.querySelector('details').open],
  ));
  const rows = visible.map((message) => {
    const item = document.createElement('li');
    const own = message.from === username;
    item.classList.toggle('own', own);
    item.classList.toggle('message-enter', sameConversation && !rendered.has(message.ciphertextPreview));
    item.dataset.ciphertext = message.ciphertextPreview;
    if (!peer || groupId) {
      const participant = document.createElement('span');
      participant.className = 'message-participant';
      const count = message.recipients ? '（已加密给 ' + message.recipients + ' 人）' : '';
      participant.textContent = own
        ? (message.group ? '发给群 · ' + message.group.name + count : '发给 ' + displayName(message.to))
        : displayName(message.from);
      item.append(participant);
    }
    const body = document.createElement('span');
    body.textContent = message.text;
    const metadata = document.createElement('div');
    metadata.className = 'message-meta';
    const time = document.createElement('time');
    time.dateTime = message.time;
    time.textContent = new Date(message.time).toLocaleTimeString('zh-CN', {
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
    const evidence = document.createElement('details');
    evidence.open = rendered.get(message.ciphertextPreview) ?? false;
    const summary = document.createElement('summary');
    summary.textContent = '密文';
    const sequence = document.createElement('p');
    sequence.textContent = '序号 ' + message.sequence;
    const ciphertext = document.createElement('code');
    ciphertext.textContent = message.ciphertextPreview;
    evidence.append(summary, sequence, ciphertext);
    metadata.append(evidence, time);
    item.append(body, metadata);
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

function renderGroups(username, online, peers, activeGroup, sessions) {
  const key = JSON.stringify([online, peers, activeGroup, sessions]);
  if (key !== lastGroupPicker) {
    lastGroupPicker = key;
    // 会话状态变化会触发重建，必须保住用户已勾选的成员，否则勾选会被清空。
    const checked = new Set([...groupPicker.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value));
    if (peers.length) {
      groupPicker.replaceChildren(...peers.map((user) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = user;
        input.checked = checked.has(user);
        const text = document.createElement('span');
        text.textContent = displayName(user) + (sessions[user]?.phase === 'ready' ? '（已协商）' : '');
        label.append(input, text);
        return label;
      }));
    } else {
      const empty = document.createElement('p');
      empty.className = 'chat-status';
      empty.textContent = online ? '暂无其他在线账号' : '尚未持证连接';
      groupPicker.replaceChildren(empty);
    }
    const isOwner = Boolean(activeGroup) && activeGroup.owner === username;
    const rows = [];
    if (activeGroup) {
      for (const member of activeGroup.members) {
        const item = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = displayName(member) + (member === username ? '（我）' : '');
        item.append(name);
        if (member === activeGroup.owner) {
          const owner = document.createElement('span');
          owner.className = 'group-owner';
          owner.textContent = '群主';
          item.append(owner);
        } else if (isOwner) {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'secondary';
          remove.dataset.groupAction = 'remove';
          remove.dataset.member = member;
          remove.textContent = '移出';
          item.append(remove);
        } else {
          item.append(document.createElement('span'));
        }
        rows.push(item);
      }
      if (isOwner) {
        for (const user of peers.filter((candidate) => !activeGroup.members.includes(candidate))) {
          const item = document.createElement('li');
          const name = document.createElement('span');
          name.textContent = displayName(user);
          const add = document.createElement('button');
          add.type = 'button';
          add.className = 'secondary';
          add.dataset.groupAction = 'add';
          add.dataset.member = user;
          add.textContent = '邀请';
          item.append(name, add);
          rows.push(item);
        }
      }
    }
    groupMemberList.dataset.groupId = activeGroup?.id ?? '';
    groupMemberList.replaceChildren(...rows);
  }
  groupManage.hidden = !activeGroup;
  groupHint.textContent = activeGroup
    ? activeGroup.owner === username ? '你是群主：可以邀请在线账号，或把成员移出群。' : '群主：' + displayName(activeGroup.owner)
    : '';
  groupLeave.hidden = !activeGroup;
  groupLeave.textContent = activeGroup?.owner === username ? '解散群聊' : '退出群聊';
  groupLeave.disabled = busy || !activeGroup;
  groupCreate.disabled = busy || !online || !peers.length;
}

function render() {
  if (!current) return;
  const { username, pid, certificate, adminOrigin, serviceAvailable, peers, chat, revokedHistory = [] } = current;
  const title = displayName(username) + ' 客户端';
  byId('client-title').textContent = title;
  document.title = title + ' · 数字认证实验台';
  byId('client-process').textContent = 'PID ' + pid;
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
  notice(unavailable, serviceAvailable ? '' : '服务端离线。重启后可重新连接。');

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
  notice(byId('certificate-help'), needsReplacement ? '请重新申请，获签后再持证连接。'
    : certificateStatus === 'issued' && expiresSoon ? '证书将在 24 小时内到期。' : '');
  requestButton.textContent = needsReplacement ? '重新申请证书' : '生成 CSR 并申请';
  requestButton.hidden = certificateStatus === 'pending' || certificateStatus === 'issued';
  requestButton.disabled = busy || !serviceAvailable || requestButton.hidden;
  certificateReview.hidden = !hasAdminOrigin || !(needsReplacement || certificateStatus === 'pending');
  renderRevoked(revokedHistory, serviceAvailable);

  const phase = serviceAvailable ? chat?.phase ?? 'offline' : 'offline';
  const online = phase === 'online';
  badge(byId('connection-status'), connectionLabels[phase],
    { online: 'issued', connecting: 'pending', rejected: 'revoked' }[phase]);
  const detail = chat?.detail;
  notice(byId('connection-detail'), phase === 'connecting' || (online && detail === '证书验证和账号绑定通过')
    ? '' : detail);
  connectButton.textContent = certificateStatus === 'revoked' ? '用旧证书重连验证' : '持证连接';
  const canDisconnect = phase === 'online' || phase === 'connecting';
  connectButton.hidden = canDisconnect || !['issued', 'revoked'].includes(certificateStatus);
  connectButton.disabled = busy || !serviceAvailable || connectButton.hidden;
  disconnectButton.hidden = !canDisconnect;
  disconnectButton.disabled = busy || disconnectButton.hidden;

  const availablePeers = online ? peers : [];
  const groupList = current.groups ?? [];
  const options = JSON.stringify([online, availablePeers, groupList.map((group) => [group.id, group.name, group.members, group.owner])]);
  if (options !== lastPeers) {
    const previous = peerSelect.value;
    const choices = [
      ...availablePeers.map((user) => new Option(displayName(user), user)),
      ...groupList.map((group) => new Option('群 · ' + group.name, 'group:' + group.id)),
    ];
    const prompt = availablePeers.length || groupList.length ? '选择会话对象' : online ? '无人在线' : '未连接';
    peerSelect.replaceChildren(new Option(prompt, ''), ...choices);
    if (availablePeers.includes(previous) || groupList.some((group) => 'group:' + group.id === previous)) {
      peerSelect.value = previous;
    } else if (online && previous && !previous.startsWith('group:')) disconnectedPeer = previous;
    lastPeers = options;
  }
  const peer = peerSelect.value;
  const activeGroup = peer.startsWith('group:') ? groupList.find((group) => 'group:' + group.id === peer) : undefined;
  const groupPeers = activeGroup ? activeGroup.members.filter((member) => member !== username) : [];
  if (!online || peer) disconnectedPeer = '';
  let peerNotice = '';
  if (disconnectedPeer) {
    const presence = availablePeers.includes(disconnectedPeer) ? ' 已上线。请重新选择会话对象。' : ' 已离线。';
    const saved = drafts.has(disconnectedPeer) ? '草稿已保留。' : '';
    peerNotice = displayName(disconnectedPeer) + presence + saved;
  }
  notice(byId('peer-feedback'), peerNotice);
  const heading = activeGroup ? '群聊 · ' + activeGroup.name : peer ? '与 ' + displayName(peer) + ' 聊天' : '加密聊天';
  if (conversationHeading.textContent !== heading) conversationHeading.textContent = heading;
  const sessions = chat?.secure ?? {};
  const session = activeGroup ? undefined : Object.hasOwn(sessions, peer) ? sessions[peer] : undefined;
  const readyMembers = groupPeers.filter((member) => sessions[member]?.phase === 'ready');
  const waitingMembers = groupPeers.filter((member) => sessions[member]?.phase !== 'ready');
  const ready = online && (activeGroup ? readyMembers.length > 0 : session?.phase === 'ready');
  badge(byId('session-status'),
    activeGroup
      ? readyMembers.length ? readyMembers.length + '/' + groupPeers.length + ' 人已协商' : '未协商'
      : ready ? 'AES-256-GCM 已启用' : session ? '正在协商' : '未协商',
    ready ? 'issued' : activeGroup || session ? 'pending' : '');
  byId('local-session-details').hidden = Boolean(activeGroup) || !session;
  fields(byId('local-session-fields'), [
    ['会话编号', session?.id], ['协商摘要 SHA-256', session?.transcript], ['对端证书指纹', session?.peerFingerprint],
    ['身份认证', online ? '证书与账号匹配' : ''],
    ['成功解密', session?.received], ['完整性拒绝', session?.rejected],
  ]);
  peerSelect.disabled = busy || (!availablePeers.length && !groupList.length);
  negotiateButton.textContent = activeGroup ? '逐个协商成员' : '协商会话密钥';
  negotiateButton.hidden = !online || !peer || (!activeGroup && Boolean(session)) || (Boolean(activeGroup) && !waitingMembers.length);
  negotiateButton.disabled = busy || negotiateButton.hidden;
  if (composingFor !== peer) {
    composingFor = peer;
    messageInput.value = drafts.get(peer) ?? '';
    byId('local-session-details').open = false;
  }
  messageInput.disabled = !ready;
  messageInput.maxLength = activeGroup ? 800 : 1000;
  messageInput.placeholder = ready ? (activeGroup ? '发到群聊，按成员逐个加密' : '输入消息') : '';
  sendButton.disabled = busy || !ready;
  integrityButton.disabled = busy || !ready || Boolean(activeGroup);
  integrityButton.hidden = Boolean(activeGroup);
  const integrityMessage = session?.rejected
    ? '完整性校验已拒收 ' + session.rejected + ' 条消息。'
    : integritySent === session?.id ? '篡改测试包已发送，请在对端查看拒收结果。' : '';
  notice(byId('local-integrity-result'), integrityMessage);
  const emptyText = !online ? '持证连接后开始聊天'
    : !availablePeers.length && !groupList.length ? '等待对方上线'
    : !peer ? '先选择会话对象'
    : activeGroup && !groupPeers.length ? '这个群还没有其他成员'
    : ready ? '发送第一条消息' : activeGroup ? '先与成员协商会话密钥' : '先协商会话密钥';
  renderMessages(username, chat?.messages ?? [], peer, emptyText);
  renderGroups(username, online, availablePeers, activeGroup, sessions);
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
negotiateButton.addEventListener('click', async () => {
  const peer = peerSelect.value;
  if (!peer.startsWith('group:')) {
    void perform('negotiate', { peer });
    return;
  }
  const group = (current?.groups ?? []).find((item) => 'group:' + item.id === peer);
  if (!group) return;
  const sessions = current?.chat?.secure ?? {};
  for (const member of group.members) {
    if (member === current.username || sessions[member]) continue;
    if (!(await perform('negotiate', { peer: member }))) return;
  }
});
groupCreate.addEventListener('click', async () => {
  const name = groupNameInput.value.trim();
  const members = [...groupPicker.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value);
  notice(groupFeedback);
  if (!name) {
    notice(groupFeedback, '请先填写群名称。');
    return;
  }
  if (!members.length) {
    notice(groupFeedback, '请至少勾选一位成员。');
    return;
  }
  const data = await perform('group-create', { name, members });
  if (!data?.group) return;
  groupNameInput.value = '';
  for (const input of groupPicker.querySelectorAll('input[type="checkbox"]')) input.checked = false;
  peerSelect.value = 'group:' + data.group.id;
  lastPeers = '';
  render();
});
groupMemberList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-group-action]');
  if (!button) return;
  const groupId = groupMemberList.dataset.groupId;
  const member = button.dataset.member;
  if (!groupId || !member) return;
  await perform('group-members', button.dataset.groupAction === 'add'
    ? { id: groupId, add: [member] }
    : { id: groupId, remove: [member] });
});
groupLeave.addEventListener('click', async () => {
  const groupId = groupMemberList.dataset.groupId;
  if (!groupId) return;
  const group = (current?.groups ?? []).find((item) => item.id === groupId);
  // 群主退出等于解散，不可恢复，先确认一次。
  if (group && group.owner === current.username &&
      !window.confirm('解散后群成员名单和这个群的会话记录将不再可见，确定解散「' + group.name + '」？')) return;
  if (!(await perform('group-leave', { id: groupId }))) return;
  peerSelect.value = '';
  lastPeers = '';
  render();
});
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
