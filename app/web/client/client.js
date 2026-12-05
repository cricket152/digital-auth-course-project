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
const certificateReview = byId('certificate-review');
const unavailable = byId('client-unavailable');

const chatApp = byId('chat-app');
const conversationList = byId('conversation-list');
const conversationSearch = byId('conversation-search');
const messageInput = byId('local-message');
const messages = byId('local-messages');
const chatFeedback = byId('chat-feedback');
const fileInput = byId('chat-file');
const attachButton = byId('chat-attach');
const stickersButton = byId('chat-stickers');
const stickerPanel = byId('sticker-panel');
const favoriteStickers = byId('favorite-stickers');
const pinButton = byId('chat-pin');
const chatForm = byId('local-send-form');

const friendDialog = byId('friend-dialog');
const friendSearchForm = byId('friend-search-form');
const friendUsername = byId('friend-username');
const friendResult = byId('friend-search-result');
const friendRequests = byId('friend-requests');
const friendFeedback = byId('friend-feedback');
const groupDialog = byId('group-dialog');
const groupSettings = byId('group-settings-dialog');
const groupPicker = byId('group-member-picker');
const groupNameInput = byId('group-name');
const groupCreate = byId('group-create');
const groupCreateFeedback = byId('group-create-feedback');
const groupRows = byId('group-member-list');
const groupFeedback = byId('group-feedback');
const groupLeave = byId('group-leave');
const groupDismiss = byId('group-dismiss');

const fileLimit = 5 * 1024 * 1024;
const mobileLayout = window.matchMedia('(max-width: 740px)');
const tones = ['blue', 'green', 'yellow', 'red'];
const stickers = {
  wave: ['👋', '嗨'], cheer: ['🙌', '加油'], thanks: ['🙏', '谢谢'], laugh: ['😂', '哈哈'],
  yay: ['🎉', '好耶'], heart: ['💖', '比心'], think: ['🤔', '想想'], goodnight: ['🌙', '晚安'],
};
const emptyContacts = { friends: [], incoming: [], outgoing: [] };
const certificateLabels = { pending: '待审批', issued: '已签发', revoked: '已停用', expired: '已过期' };
const connectionLabels = { offline: '离线', connecting: '正在握手', online: '已持证上线', rejected: '接入被拒绝' };
const actionFeedback = {
  request: [byId('certificate-feedback'), '正在生成并提交证书申请…'],
  'probe-revoked': [byId('certificate-feedback'), '正在复核旧证书…'],
  connect: [byId('connection-feedback'), '正在连接聊天服务…'],
  disconnect: [byId('connection-feedback'), '正在断开连接…'],
  negotiate: [chatFeedback, '正在协商会话密钥…'],
  send: [chatFeedback, '正在加密发送…'],
  'send-file': [chatFeedback, '正在加密发送文件…'],
  'send-sticker': [chatFeedback, '正在加密发送贴纸…'],
  'test-integrity': [chatFeedback, '正在发送篡改测试包…'],
  'friend-search': [friendFeedback, '正在查找账号…'],
  'friend-request': [friendFeedback, '正在发送好友申请…'],
  'friend-accept': [friendFeedback, '正在通过好友申请…'],
  'friend-decline': [friendFeedback, '正在拒绝好友申请…'],
  'friend-cancel': [friendFeedback, '正在撤回好友申请…'],
  'group-create': [groupCreateFeedback, '正在创建群聊…'],
  'group-members': [groupFeedback, '正在更新群成员…'],
  'group-leave': [groupFeedback, '正在退出群聊…'],
  'group-dismiss': [groupFeedback, '正在解散群聊…'],
};

const drafts = new Map();
const pendingFiles = new Map();
const threadNotices = new Map();
const unread = new Map();
const conversationRows = new Map();
let current;
let busy = false;
let selected = '';
let historyKeys;
let searchMatch;
let dismissingGroup = '';
let integritySent = '';
let lastRevoked = '';
let lastMessages = '';
let messageConversation = '';
let readyToSend = false;
let preferenceOwner = '';
let pinned = new Set();
let favorites = new Set();
let automaticNegotiationTimer;
let automaticNegotiationPending = '';
let automaticNegotiationCertificate = '';
let onlineEpoch = 0;
let onlineEpochSignature = '';
const automaticNegotiationAttempts = new Set();

function displayName(name) {
  if (name === 'alice') return 'Alice';
  if (name === 'bob') return 'Bob';
  return name;
}

function make(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function symbol(name) {
  const node = make('span', 'symbol', name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function notice(element, text = '', state = '') {
  setText(element, text);
  if (element.dataset.state !== state) element.dataset.state = state;
  element.hidden = !text;
}

function badge(element, label, state = '') {
  setText(element, label);
  element.dataset.state = state;
}

function fields(list, entries) {
  const visible = entries.filter(([, value]) => value !== null && value !== undefined && value !== '');
  const key = JSON.stringify(visible);
  if (list.dataset.values === key) return;
  list.dataset.values = key;
  list.replaceChildren(...visible.flatMap(([title, value]) => [make('dt', '', title), make('dd', '', value)]));
}

function renderChildren(parent, key, build) {
  const signature = JSON.stringify(key);
  if (parent.dataset.values === signature) return;
  parent.dataset.values = signature;
  parent.replaceChildren(...build());
}

function arrange(parent, nodes) {
  const keep = new Set(nodes);
  for (const child of [...parent.children]) {
    if (!keep.has(child)) child.remove();
  }
  nodes.forEach((node, index) => {
    const current = parent.children[index];
    if (node !== current) parent.insertBefore(node, current ?? null);
  });
}

function preferenceKey() {
  return 'digital-auth-chat-preferences:' + preferenceOwner;
}

function loadPreferences(username) {
  if (preferenceOwner === username) return;
  preferenceOwner = username;
  pinned = new Set();
  favorites = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey()));
    if (Array.isArray(saved?.pinned)) {
      pinned = new Set(saved.pinned.filter((key) => typeof key === 'string'));
    }
    if (Array.isArray(saved?.favorites)) {
      favorites = new Set(saved.favorites.filter((key) => Object.hasOwn(stickers, key)));
    }
  } catch {
    // The active page still works if browser storage is unavailable.
  }
  renderFavorites();
}

function savePreferences() {
  try {
    localStorage.setItem(preferenceKey(), JSON.stringify({ pinned: [...pinned], favorites: [...favorites] }));
  } catch {
    // Keep the selection for the current page.
  }
}

function messageKey(message) {
  return JSON.stringify([message.from, message.group?.id, message.id ??
    [message.to, message.time, message.sequence, message.ciphertextPreview]]);
}

function messagePeer(message, username) {
  if (message.group) return 'group:' + message.group.id;
  return message.from === username ? message.to : message.from;
}

function updateUnread(state) {
  const next = new Set();
  for (const message of state.chat?.messages ?? []) {
    const id = messageKey(message);
    if (historyKeys && !historyKeys.has(id) && !next.has(id) && message.from !== state.username) {
      const key = messagePeer(message, state.username);
      if (key !== selected || document.visibilityState !== 'visible') {
        unread.set(key, (unread.get(key) ?? 0) + 1);
      }
    }
    next.add(id);
  }
  historyKeys = next;
}

function timeOf(value, list = false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  if (list && date.toDateString() !== new Date().toDateString()) {
    return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  }
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function sizeOf(bytes) {
  if (bytes < 1024) return bytes + ' B';
  const scale = bytes < 1024 * 1024 ? 1024 : 1024 * 1024;
  return (bytes / scale).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + (scale === 1024 ? ' KB' : ' MB');
}

function describe(message) {
  if (message.kind === 'file') return '文件 · ' + (message.attachment?.name ?? message.text);
  if (message.kind === 'sticker') return (stickers[message.sticker]?.[0] ?? '') + ' 贴纸';
  return message.text;
}

function avatarContent(avatar, key, name, isGroup, live) {
  const index = Array.from(key).reduce((sum, char) => sum + char.codePointAt(0), 0) % tones.length;
  avatar.dataset.tone = tones[index];
  renderChildren(avatar, [name, isGroup, live], () => {
    const mark = isGroup ? symbol('groups') : document.createTextNode(Array.from(name)[0]?.toUpperCase() ?? '');
    if (isGroup || live === undefined) return [mark];
    const dot = make('span', 'presence-dot');
    dot.dataset.online = String(live);
    dot.setAttribute('aria-hidden', 'true');
    return [mark, dot];
  });
}

function conversationEntries(username, groups, contacts, online, history) {
  const entries = new Map();
  for (const group of groups) {
    const key = 'group:' + group.id;
    entries.set(key, { key, name: group.name, group, time: group.created_at });
  }
  function addPerson(key) {
    if (key && key !== username && !entries.has(key)) {
      entries.set(key, { key, name: displayName(key), live: online.has(key) });
    }
  }
  contacts.friends.forEach(addPerson);
  for (const message of history) {
    const key = messagePeer(message, username);
    if (!message.group) addPerson(key);
    const entry = entries.get(key);
    if (!entry) continue;
    entry.last = message;
    entry.time = message.time;
  }
  return entries;
}

function conversationRow(key) {
  let row = conversationRows.get(key);
  if (row) return row;
  const item = make('li');
  const button = make('button', 'conversation-item');
  button.type = 'button';
  button.dataset.peer = key;
  const avatar = make('span', 'conversation-avatar');
  avatar.setAttribute('aria-hidden', 'true');
  const label = make('span', 'conversation-label');
  const name = make('span', 'conversation-name');
  const preview = make('span', 'conversation-preview');
  label.append(name, preview);
  const tail = make('span', 'conversation-tail');
  const time = make('time', 'conversation-time');
  const count = make('span', 'conversation-unread');
  const pin = symbol('push_pin');
  pin.classList.add('conversation-pin');
  tail.append(time, count, pin);
  button.append(avatar, label, tail);
  item.append(button);
  row = { item, button, avatar, name, preview, time, count, pin };
  conversationRows.set(key, row);
  return row;
}

function renderConversationList(entries, username) {
  const query = conversationSearch.value.trim().toLocaleLowerCase('zh-CN');
  const focused = conversationList.contains(document.activeElement) ? document.activeElement : null;
  for (const key of conversationRows.keys()) {
    if (!entries.has(key)) conversationRows.delete(key);
  }
  const matches = [...entries.values()].filter(({ key, name, last }) =>
    [key, name, last && describe(last)].some((word) => word?.toLocaleLowerCase('zh-CN').includes(query))
  );
  matches.sort((left, right) => Number(pinned.has(right.key)) - Number(pinned.has(left.key)) ||
    (Date.parse(right.time) || 0) - (Date.parse(left.time) || 0) || left.name.localeCompare(right.name, 'zh-CN'));
  const visible = matches.map(({ key, name, group, live, last }) => {
    const row = conversationRow(key);
    avatarContent(row.avatar, key, name, Boolean(group), live);
    const isPinned = pinned.has(key);
    const count = unread.get(key) ?? 0;
    const draft = drafts.has(key) || pendingFiles.has(key);
    let preview = group ? group.members.length + ' 位成员' : live ? '在线' : '离线';
    if (last) {
      const sender = last.from === username ? '你：' : group ? displayName(last.from) + '：' : '';
      preview = sender + describe(last);
    }
    if (draft) preview = '草稿';
    setText(row.name, name);
    setText(row.preview, preview);
    if (last?.time) row.time.dateTime = last.time;
    row.time.hidden = !last;
    setText(row.time, last ? timeOf(last.time, true) : '');
    row.count.hidden = !count;
    setText(row.count, count > 99 ? '99+' : String(count));
    row.pin.hidden = !isPinned;
    row.button.setAttribute('aria-current', selected === key ? 'true' : 'false');
    row.button.setAttribute('aria-label', [name, isPinned && '已置顶', count && count + ' 条未读'].filter(Boolean).join('，'));
    return row.item;
  });
  arrange(conversationList, visible);
  if (focused?.isConnected && focused !== document.activeElement) focused.focus({ preventScroll: true });
  const empty = byId('conversation-list-empty');
  empty.hidden = visible.length > 0;
  setText(empty, query ? '没有匹配的会话' : '添加好友，开始聊天');
}

function stickerBody(id) {
  const [face, label] = stickers[id];
  const art = make('span', 'sticker-face', face);
  art.setAttribute('aria-hidden', 'true');
  return [art, make('span', 'sticker-label', label)];
}

function messageBody(message) {
  if (message.kind === 'sticker' && Object.hasOwn(stickers, message.sticker)) {
    const sticker = make('span', 'chat-sticker');
    sticker.dataset.sticker = message.sticker;
    sticker.append(...stickerBody(message.sticker));
    return sticker;
  }
  if (message.kind === 'file' && message.attachment) {
    const { id, name, size } = message.attachment;
    const link = make('a', 'message-file');
    link.href = '/api/files/' + encodeURIComponent(id);
    link.download = name;
    link.setAttribute('aria-label', '下载 ' + name + '，' + sizeOf(size));
    const info = make('span', 'message-file-info');
    info.append(make('strong', '', name), make('small', '', sizeOf(size)));
    link.append(symbol('description'), info, symbol('download'));
    return link;
  }
  return make('span', 'message-text', message.text);
}

function buildMessage(message, username) {
  const item = make('li');
  const own = message.from === username;
  item.dataset.message = messageKey(message);
  item.classList.toggle('own', own);
  if (message.group && !own) item.append(make('span', 'message-participant', displayName(message.from)));
  item.append(messageBody(message));
  const metadata = make('div', 'message-meta');
  if (message.ciphertextPreview) {
    const evidence = make('details');
    evidence.append(make('summary', '', '密文'), make('p', '', '序号 ' + message.sequence),
      make('code', '', message.ciphertextPreview));
    metadata.append(evidence);
  }
  const time = make('time', '', timeOf(message.time));
  time.dateTime = message.time;
  metadata.append(time);
  item.append(metadata);
  return item;
}

function renderMessages(username, history, peer, emptyText) {
  const visible = peer ? history.filter((message) => messagePeer(message, username) === peer) : [];
  const signature = JSON.stringify([peer, visible.length ? visible : emptyText]);
  if (signature === lastMessages) return;
  const sameThread = messageConversation === peer && lastMessages !== '';
  const scrollTop = messages.scrollTop;
  const follow = !sameThread || messages.scrollHeight - scrollTop - messages.clientHeight < 32;
  const rendered = new Map([...messages.querySelectorAll('li[data-message]')].map((item) => [item.dataset.message, item]));
  const rows = visible.map((message) => {
    const existing = sameThread ? rendered.get(messageKey(message)) : undefined;
    const item = existing ?? buildMessage(message, username);
    item.classList.toggle('message-enter', sameThread && !existing);
    return item;
  });
  if (!rows.length) rows.push(make('li', 'local-empty-messages', emptyText));
  arrange(messages, rows);
  messages.scrollTop = follow ? messages.scrollHeight : scrollTop;
  messageConversation = peer;
  lastMessages = signature;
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

function renderConnection(state, phase) {
  const { username, pid, certificate, adminOrigin, serviceAvailable, chat, revokedHistory = [] } = state;
  const title = displayName(username) + ' 客户端';
  setText(byId('client-title'), title);
  if (document.title !== title + ' · 数字认证实验台') document.title = title + ' · 数字认证实验台';
  setText(byId('client-process'), 'PID ' + pid);
  byId('client-process-info').hidden = false;
  const hasAdmin = /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(adminOrigin);
  for (const [link, section] of [['open-admin', 'admin'], ['open-verify', 'verify'], ['open-evidence', 'evidence']]) {
    const element = byId(link);
    if (hasAdmin) element.href = adminOrigin + '/#' + section;
    element.hidden = !hasAdmin;
  }
  if (hasAdmin) certificateReview.href = adminOrigin + '/#admin';
  notice(unavailable, serviceAvailable ? '' : '服务端离线。重启后可重新连接。');

  const status = certificate?.status;
  const needsReplacement = status === 'revoked' || status === 'expired';
  badge(byId('client-certificate-status'), certificateLabels[status] ?? '未申请', status);
  byId('client-certificate-details').hidden = !certificate;
  fields(byId('client-certificate-fields'), [
    ['申请编号', certificate?.id], ['序列号', certificate?.serial], ['SHA-256 指纹', certificate?.fingerprint],
    ['到期时间', certificate?.expires_at && new Date(certificate.expires_at).toLocaleString('zh-CN')],
  ]);
  const remaining = Date.parse(certificate?.expires_at) - Date.now();
  const expiresSoon = status === 'issued' && remaining > 0 && remaining <= 24 * 60 * 60 * 1000;
  notice(byId('certificate-help'), needsReplacement ? '请重新申请，获签后再持证连接。'
    : expiresSoon ? '证书将在 24 小时内到期。' : '');
  setText(requestButton, needsReplacement ? '重新申请证书' : '生成 CSR 并申请');
  requestButton.hidden = status === 'pending' || status === 'issued';
  requestButton.disabled = busy || !serviceAvailable || requestButton.hidden;
  certificateReview.hidden = !hasAdmin || !(needsReplacement || status === 'pending');
  renderRevoked(revokedHistory, serviceAvailable);

  const phaseTone = { online: 'issued', connecting: 'pending', rejected: 'revoked' }[phase];
  badge(byId('connection-status'), connectionLabels[phase], phaseTone);
  const topStatus = byId('connection-indicator');
  if (topStatus) badge(topStatus, phase === 'online' ? '在线' : connectionLabels[phase], phaseTone);
  const detail = phase === 'connecting' || (phase === 'online' && chat?.detail === '证书验证和账号绑定通过')
    ? '' : chat?.detail;
  const connectionHint = detail || (phase === 'offline' && status === 'issued' && current.automaticConnect
    ? '客户端将自动完成持证连接。' : '');
  notice(byId('connection-detail'), connectionHint);
  setText(connectButton, status === 'revoked' ? '用旧证书重连验证'
    : current.automaticConnect ? '立即连接' : '持证连接');
  const canDisconnect = phase === 'online' || phase === 'connecting';
  connectButton.hidden = canDisconnect || !['issued', 'revoked'].includes(status);
  connectButton.disabled = busy || !serviceAvailable || connectButton.hidden;
  disconnectButton.hidden = !canDisconnect;
  disconnectButton.disabled = busy || disconnectButton.hidden;
}

function socialRow(username, detail, actions, className = 'social-row', tag = 'li') {
  const row = make(tag, className);
  const avatar = make('span', 'conversation-avatar');
  avatar.setAttribute('aria-hidden', 'true');
  avatarContent(avatar, username, displayName(username), false);
  const label = make('span', 'social-label');
  label.append(make('strong', '', displayName(username)));
  if (detail) label.append(make('small', '', detail));
  const controls = make('span', 'social-actions');
  controls.append(...actions);
  row.append(avatar, label, controls);
  return row;
}

function socialButton(action, username, label, category, secondary = false) {
  const button = make('button', secondary ? 'secondary' : '', label);
  button.type = 'button';
  if (category === 'friend') {
    button.dataset.friendAction = action;
    button.dataset.friendUser = username;
  } else {
    button.dataset.groupAction = action;
    button.dataset.member = username;
  }
  return button;
}

function relationOf(username, contacts) {
  if (username === current.username) return 'self';
  for (const [list, relation] of [['friends', 'friend'], ['incoming', 'incoming'], ['outgoing', 'outgoing']]) {
    if (contacts[list].includes(username)) return relation;
  }
  return 'none';
}

function renderFriends(contacts) {
  if (!friendDialog.open) return;
  const labels = { self: '当前账号', friend: '已是好友', incoming: '等你通过', outgoing: '等待回应' };
  const actions = {
    friend: [['chat', '发消息']],
    incoming: [['accept', '通过'], ['decline', '拒绝']],
    outgoing: [['cancel', '撤回']],
    none: [['request', '添加好友']],
  };
  const buttons = (relation, user) => (actions[relation] ?? []).map(([action, label], i) =>
    socialButton(action, user, label, 'friend', i > 0 || action === 'cancel'));
  const found = searchMatch?.contact;
  const relation = found ? relationOf(found.username, contacts) : '';
  renderChildren(friendResult, [searchMatch, relation], () => {
    if (found) return [socialRow(found.username, labels[relation], buttons(relation, found.username), 'social-row', 'div')];
    return searchMatch ? [make('p', 'social-empty', '未找到该账号')] : [];
  });
  renderChildren(friendRequests, [contacts.incoming, contacts.outgoing], () => {
    const rows = [];
    for (const kind of ['incoming', 'outgoing']) {
      for (const user of contacts[kind]) rows.push(socialRow(user, labels[kind], buttons(kind, user)));
    }
    return rows.length ? rows : [make('li', 'social-empty', '暂无好友申请')];
  });
  friendSearchForm.querySelector('button[type="submit"]').disabled = busy || !current.serviceAvailable;
  for (const button of friendDialog.querySelectorAll('button[data-friend-action]')) {
    button.disabled = busy || !current.serviceAvailable;
  }
}

function renderGroupDialogs(group, friends, online) {
  if (groupDialog.open) {
    const chosen = new Set([...groupPicker.querySelectorAll('input:checked')].map((input) => input.value));
    renderChildren(groupPicker, friends, () => {
      if (!friends.length) return [make('p', 'social-empty', '先添加好友，再发起群聊')];
      return friends.map((user) => {
        const label = make('label');
        const input = make('input');
        input.type = 'checkbox';
        input.value = user;
        input.checked = chosen.has(user);
        label.append(input, make('span', '', displayName(user)));
        return label;
      });
    });
    groupCreate.disabled = busy || !current.serviceAvailable || !groupPicker.querySelector('input:checked');
  }
  if (!groupSettings.open) return;
  if (!group) {
    groupSettings.close();
    return;
  }
  const { id, members, owner } = group;
  const isOwner = owner === current.username;
  const candidates = isOwner ? friends.filter((user) => !members.includes(user)) : [];
  setText(byId('group-manage-hint'), group.name + ' · ' + members.length + ' 位成员');
  renderChildren(groupRows, [id, members, owner, members.map((user) => online.has(user)), candidates], () => {
    const rows = members.map((member) => {
      const own = member === current.username;
      const detail = [
        own && '我', member === owner && '群主', online.has(member) ? '在线' : '离线',
      ].filter(Boolean).join(' · ');
      const actions = isOwner && !own ? [socialButton('remove', member, '移出', 'group', true)] : [];
      return socialRow(member, detail, actions, 'group-member-row');
    });
    for (const member of candidates) {
      rows.push(socialRow(member, '好友', [socialButton('add', member, '邀请', 'group', true)], 'group-member-row'));
    }
    return rows;
  });
  const blocked = busy || !current.serviceAvailable;
  groupRows.querySelectorAll('button').forEach((button) => { button.disabled = blocked; });
  groupLeave.disabled = blocked;
  groupDismiss.hidden = !isOwner;
  groupDismiss.disabled = blocked;
  setText(groupDismiss, dismissingGroup === id ? '确认解散' : '解散群聊');
}

function renderFavorites() {
  const section = byId('favorite-sticker-section');
  section.hidden = favorites.size === 0;
  renderChildren(favoriteStickers, [...favorites], () => [...favorites].map((id) => {
    const card = make('div', 'sticker-card');
    const send = make('button');
    send.type = 'button';
    send.dataset.sticker = id;
    send.setAttribute('aria-label', '发送' + stickers[id][1] + '贴纸');
    send.append(...stickerBody(id));
    const toggle = make('button', 'favorite-sticker-button');
    toggle.type = 'button';
    toggle.dataset.favoriteSticker = id;
    toggle.append(symbol('star'));
    card.append(send, toggle);
    return card;
  }));
  for (const toggle of stickerPanel.querySelectorAll('[data-favorite-sticker]')) {
    const id = toggle.dataset.favoriteSticker;
    const saved = favorites.has(id);
    const label = (saved ? '取消收藏' : '收藏') + stickers[id][1] + '贴纸';
    toggle.setAttribute('aria-pressed', String(saved));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }
}

function updateComposer() {
  const file = pendingFiles.get(selected);
  const hasText = Boolean(messageInput.value.trim());
  const sendable = !busy && readyToSend;
  const editable = Boolean(selected);
  messageInput.disabled = !editable;
  messageInput.placeholder = '输入消息';
  attachButton.disabled = !editable || busy;
  stickersButton.disabled = !editable || busy;
  sendButton.disabled = !sendable || !(file || hasText);
  byId('chat-file-draft').hidden = !file;
  byId('chat-file-remove').disabled = busy;
  if (file) setText(byId('chat-file-name'), file.name + ' · ' + sizeOf(file.size));
  setText(byId('client-send-label'), file ? '发送文件' : '加密发送');
  for (const button of stickerPanel.querySelectorAll('button[data-sticker]')) button.disabled = !sendable;
}

function missingHint(missing) {
  const first = missing.slice(0, 3).map(displayName).join('、');
  return '等待 ' + first + (missing.length > 3 ? ' 等 ' + missing.length + ' 人' : '') + ' 上线';
}

function noteOnlineEpoch(phase, online) {
  const signature = phase + ':' + [...online].sort().join(',');
  if (signature === onlineEpochSignature) return;
  if (phase === 'online') onlineEpoch++;
  onlineEpochSignature = signature;
}

function queueAutomaticNegotiation(active, connected, everyone, online, sessions) {
  if (!active || !connected || busy || !current?.automaticNegotiation) return;
  const targets = everyone.filter((member) => online.has(member) && !Object.hasOwn(sessions, member));
  if (!targets.length) return;
  const certificateId = current.certificate?.id ?? '';
  if (automaticNegotiationCertificate !== certificateId) {
    automaticNegotiationCertificate = certificateId;
    automaticNegotiationAttempts.clear();
  }
  const conversation = selected;
  const key = JSON.stringify([conversation, certificateId, onlineEpoch, [...targets].sort()]);
  if (automaticNegotiationAttempts.has(key) || automaticNegotiationPending === key) return;
  automaticNegotiationPending = key;
  clearTimeout(automaticNegotiationTimer);
  automaticNegotiationTimer = setTimeout(() => {
    if (automaticNegotiationPending !== key) return;
    automaticNegotiationPending = '';
    if (busy || selected !== conversation || current?.chat?.phase !== 'online' || !current.automaticNegotiation) return;
    const currentSessions = current.chat?.secure ?? {};
    if (!targets.some((member) => !Object.hasOwn(currentSessions, member))) return;
    automaticNegotiationAttempts.add(key);
    void perform('negotiate', { peer: conversation });
  }, 0);
}

function renderThread(entry, phase, online, sessions, history) {
  const active = Boolean(entry);
  const group = entry?.group;
  const self = current.username;
  const peerSession = (peer) => Object.hasOwn(sessions, peer) ? sessions[peer] : undefined;
  const session = active && !group ? peerSession(selected) : undefined;
  const everyone = group ? group.members.filter((member) => member !== self) : active ? [selected] : [];
  const missing = everyone.filter((member) => !online.has(member));
  const toNegotiate = everyone.some((member) => online.has(member) && !peerSession(member));
  const negotiating = everyone.some((member) => peerSession(member) && peerSession(member).phase !== 'ready');
  const connected = phase === 'online';
  readyToSend = connected && everyone.length > 0 && missing.length === 0 &&
    everyone.every((member) => peerSession(member)?.phase === 'ready');
  chatApp.dataset.chatOpen = String(active);
  byId('conversation-active').hidden = !active;
  byId('conversation-empty').hidden = active;
  updateComposer();
  if (!active) return;

  setText(byId('private-chat-heading'), entry.name);
  avatarContent(byId('thread-avatar'), selected, entry.name, Boolean(group), entry.live);
  const subtitle = byId('thread-subtitle');
  setText(subtitle, group ? group.members.length + ' 位成员' : entry.live ? '在线' : '离线');
  subtitle.hidden = false;
  const pinnedNow = pinned.has(selected);
  const pinLabel = pinnedNow ? '取消置顶' : '置顶会话';
  pinButton.setAttribute('aria-pressed', String(pinnedNow));
  pinButton.setAttribute('aria-label', pinLabel);
  pinButton.title = pinLabel;
  byId('group-settings').hidden = !group;
  const sessionStatus = byId('session-status');
  sessionStatus.hidden = !readyToSend && !negotiating;
  badge(sessionStatus, readyToSend ? 'AES-256-GCM 已启用' : '正在协商', readyToSend ? 'issued' : 'pending');
  const peerNotice = !connected ? '持证连接后开始聊天'
    : missing.length ? missingHint(missing) : group && !everyone.length ? '可以邀请好友加入群聊' : '';
  notice(byId('peer-feedback'), peerNotice);
  negotiateButton.hidden = !connected || !toNegotiate;
  negotiateButton.disabled = busy || negotiateButton.hidden;
  setText(negotiateButton, group ? '一键协商群成员' : '协商会话密钥');

  byId('local-session-details').hidden = !session;
  fields(byId('local-session-fields'), [
    ['会话编号', session?.id], ['协商摘要 SHA-256', session?.transcript], ['对端证书指纹', session?.peerFingerprint],
    ['身份认证', connected ? '证书与账号匹配' : ''],
    ['成功解密', session?.received], ['完整性拒绝', session?.rejected],
  ]);
  integrityButton.disabled = busy || !readyToSend || Boolean(group);
  integrityButton.hidden = Boolean(group);
  const integrityMessage = session?.rejected
    ? '完整性校验已拒收 ' + session.rejected + ' 条消息。'
    : session && integritySent === session.id ? '篡改测试包已发送，请在对端查看拒收结果。' : '';
  notice(byId('local-integrity-result'), integrityMessage);
  const [text, state] = threadNotices.get(selected) ?? [];
  notice(chatFeedback, text, state);
  queueAutomaticNegotiation(active, connected, everyone, online, sessions);
  renderMessages(self, history, selected, readyToSend ? '发送第一条消息'
    : negotiating ? '正在建立加密会话' : peerNotice || '协商会话密钥后开始聊天');
}

function selectConversation(key, focus = true) {
  if (key === selected) return;
  selected = key;
  unread.delete(key);
  setStickerPanel(false);
  byId('local-session-details').open = false;
  messageInput.value = drafts.get(key) ?? '';
  render();
  if (key && focus && mobileLayout.matches) {
    const heading = byId('private-chat-heading');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

function render() {
  if (!current) return;
  const { username, serviceAvailable, chat, groups = [], peers = [], contacts = emptyContacts } = current;
  const online = new Set(peers);
  const history = chat?.messages ?? [];
  const phase = serviceAvailable ? chat?.phase ?? 'offline' : 'offline';
  const sessions = chat?.secure ?? {};
  noteOnlineEpoch(phase, online);
  const entries = conversationEntries(username, groups, contacts, online, history);
  if (selected && !entries.has(selected)) {
    selected = '';
    messageInput.value = '';
    setStickerPanel(false);
  }
  renderConnection(current, phase);
  renderConversationList(entries, username);
  const entry = entries.get(selected);
  renderThread(entry, phase, online, sessions, history);
  byId('new-friend').disabled = !serviceAvailable;
  byId('new-group').disabled = !serviceAvailable;
  const pending = contacts.incoming.length;
  const requestCount = byId('friend-request-count');
  if (requestCount) {
    requestCount.hidden = !pending;
    setText(requestCount, String(pending));
  }
  byId('new-friend').setAttribute('aria-label', pending ? '添加好友，' + pending + ' 条申请' : '添加好友');
  renderFriends(contacts);
  const onlineMembers = new Set(online);
  if (phase === 'online') onlineMembers.add(username);
  renderGroupDialogs(entry?.group, contacts.friends, onlineMembers);
}

async function api(route, body) {
  const options = { signal: AbortSignal.timeout(route === 'send-file' ? 60_000 : 7000) };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  try {
    const response = await fetch('/api/' + route, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || '操作失败（HTTP ' + response.status + '）。');
    return data;
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('请求超时，请稍后再试。');
    throw error;
  }
}

let refreshing;
function refresh() {
  if (refreshing) return refreshing;
  refreshing = api('state').then((state) => {
    loadPreferences(state.username);
    updateUnread(state);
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

function threadNotice(peer, text, state) {
  if (text) threadNotices.set(peer, [text, state]);
  else threadNotices.delete(peer);
  if (peer === selected) notice(chatFeedback, text, state);
}

async function perform(command, body = {}, peer = selected) {
  if (busy) return false;
  const [feedback, progress] = actionFeedback[command];
  const update = (text, state) => {
    if (feedback === chatFeedback) threadNotice(peer, text, state);
    else notice(feedback, text, state);
  };
  busy = true;
  update(progress, 'pending');
  render();
  let failure = '';
  try {
    const payload = typeof body === 'function' ? await body() : body;
    return await api(command, payload);
  } catch (error) {
    failure = error.message;
    return false;
  } finally {
    if (refreshing) await refreshing;
    await refresh();
    busy = false;
    render();
    update(failure, failure ? 'revoked' : '');
  }
}

function setStickerPanel(open) {
  stickerPanel.hidden = !open;
  stickersButton.setAttribute('aria-expanded', String(open));
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(',') + 1));
    }, { once: true });
    reader.addEventListener('error', () => reject(new Error('无法读取文件。')), { once: true });
    reader.readAsDataURL(file);
  });
}

function openDialog(dialog) {
  if (!dialog.open) dialog.showModal();
  render();
}

requestButton.addEventListener('click', () => { void perform('request'); });
connectButton.addEventListener('click', () => { void perform('connect'); });
disconnectButton.addEventListener('click', () => { void perform('disconnect'); });
byId('open-connection').addEventListener('click', () => openDialog(byId('connection-dialog')));
document.querySelectorAll('[data-open-connection]').forEach((button) => {
  button.addEventListener('click', () => openDialog(byId('connection-dialog')));
});
negotiateButton.addEventListener('click', () => { void perform('negotiate', { peer: selected }); });
integrityButton.addEventListener('click', async () => {
  const peer = selected;
  const sessionId = current?.chat?.secure?.[peer]?.id;
  if (await perform('test-integrity', { peer })) {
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

conversationSearch.addEventListener('input', render);
conversationList.addEventListener('click', (event) => {
  const row = event.target.closest('button[data-peer]');
  if (row) selectConversation(row.dataset.peer);
});
byId('chat-back').addEventListener('click', () => {
  const row = conversationRows.get(selected)?.button;
  selectConversation('');
  (row?.isConnected ? row : conversationSearch).focus({ preventScroll: true });
});
pinButton.addEventListener('click', () => {
  if (!selected) return;
  if (pinned.has(selected)) pinned.delete(selected);
  else pinned.add(selected);
  savePreferences();
  render();
});

byId('new-friend').addEventListener('click', () => {
  notice(friendFeedback);
  openDialog(friendDialog);
});
friendSearchForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const username = friendUsername.value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_]{2,23}$/.test(username)) {
    notice(friendFeedback, '请输入 3–24 位账号，由字母、数字或下划线组成。');
    return;
  }
  searchMatch = undefined;
  renderFriends(current?.contacts ?? emptyContacts);
  const data = await perform('friend-search', { username });
  if (!data) return;
  searchMatch = data;
  render();
});
friendDialog.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-friend-action]');
  if (!button) return;
  const { friendAction: action, friendUser: username } = button.dataset;
  if (action === 'chat') {
    friendDialog.close();
    selectConversation(username);
    return;
  }
  await perform('friend-' + action, { username });
});

byId('new-group').addEventListener('click', () => {
  notice(groupCreateFeedback);
  openDialog(groupDialog);
});
byId('group-form').addEventListener('change', render);
byId('group-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const members = [...groupPicker.querySelectorAll('input:checked')].map((input) => input.value);
  if (!members.length) {
    notice(groupCreateFeedback, '请至少选择一位好友。');
    return;
  }
  const defaultName = members.map(displayName).join('、').slice(0, 24);
  const name = groupNameInput.value.trim() || defaultName;
  const data = await perform('group-create', { name, members });
  if (!data?.group) return;
  if (!current.groups?.some(({ id }) => id === data.group.id)) {
    current.groups = [...(current.groups ?? []), data.group];
  }
  groupNameInput.value = '';
  groupPicker.querySelectorAll('input:checked').forEach((input) => { input.checked = false; });
  groupDialog.close();
  selectConversation('group:' + data.group.id);
});
byId('group-settings').addEventListener('click', () => {
  notice(groupFeedback);
  openDialog(groupSettings);
});
groupSettings.addEventListener('close', () => { dismissingGroup = ''; });
groupRows.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-group-action]');
  if (!button) return;
  const id = selected.slice('group:'.length);
  const { groupAction, member } = button.dataset;
  await perform('group-members', { id, [groupAction]: [member] });
});
groupLeave.addEventListener('click', async () => {
  const key = selected;
  if (await perform('group-leave', { id: key.slice('group:'.length) })) {
    groupSettings.close();
    if (selected === key) selectConversation('');
  }
});
groupDismiss.addEventListener('click', async () => {
  const id = selected.slice('group:'.length);
  if (dismissingGroup !== id) {
    dismissingGroup = id;
    setText(groupDismiss, '确认解散');
    notice(groupFeedback, '解散后，所有成员都会离开此群。');
    return;
  }
  const key = selected;
  if (await perform('group-dismiss', { id })) {
    groupSettings.close();
    if (selected === key) selectConversation('');
  }
});

messageInput.addEventListener('input', () => {
  if (!selected) return;
  if (messageInput.value) drafts.set(selected, messageInput.value);
  else drafts.delete(selected);
  updateComposer();
});
messageInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  if (!sendButton.disabled) {
    event.preventDefault();
    chatForm.requestSubmit(sendButton);
  }
});
attachButton.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file || !selected) return;
  if (!file.size || file.size > fileLimit) {
    threadNotice(selected, file.size ? '请选择 5 MiB 以内的文件。' : '请选择非空文件。', 'revoked');
    return;
  }
  pendingFiles.set(selected, file);
  threadNotice(selected);
  render();
});
byId('chat-file-remove').addEventListener('click', () => {
  pendingFiles.delete(selected);
  render();
  messageInput.focus();
});
stickersButton.addEventListener('click', () => setStickerPanel(stickerPanel.hidden));
document.addEventListener('click', (event) => {
  if (!stickerPanel.hidden && !stickerPanel.contains(event.target) && !stickersButton.contains(event.target)) {
    setStickerPanel(false);
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !stickerPanel.hidden) {
    setStickerPanel(false);
    stickersButton.focus();
  }
});
stickerPanel.addEventListener('click', async (event) => {
  const favorite = event.target.closest('button[data-favorite-sticker]');
  if (favorite) {
    const id = favorite.dataset.favoriteSticker;
    const oldFavorite = favoriteStickers.contains(favorite);
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    savePreferences();
    renderFavorites();
    updateComposer();
    if (oldFavorite && !favorite.isConnected) {
      stickerPanel.querySelector('button[data-favorite-sticker="' + id + '"]')?.focus();
    }
    return;
  }
  const emoji = event.target.closest('button[data-emoji]')?.dataset.emoji;
  if (emoji && selected) {
    const { selectionStart, selectionEnd, value, maxLength } = messageInput;
    if (value.length - selectionEnd + selectionStart + emoji.length <= maxLength) {
      messageInput.setRangeText(emoji, selectionStart, selectionEnd, 'end');
      messageInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setStickerPanel(false);
    messageInput.focus();
    return;
  }
  const sticker = event.target.closest('button[data-sticker]')?.dataset.sticker;
  if (!sticker || !Object.hasOwn(stickers, sticker) || !readyToSend || busy) return;
  setStickerPanel(false);
  const peer = selected;
  if (await perform('send-sticker', { peer, sticker }) && selected === peer) messageInput.focus();
});

chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!readyToSend || busy || !selected) return;
  const peer = selected;
  const text = messageInput.value;
  const file = pendingFiles.get(peer);
  if (file) {
    if (!(await perform('send-file', async () => ({ peer, name: file.name, data: await readFileBase64(file) })))) return;
    if (pendingFiles.get(peer) === file) pendingFiles.delete(peer);
  } else {
    if (!text.trim() || !(await perform('send', { peer, text }))) return;
    if (drafts.get(peer) === text) drafts.delete(peer);
    if (selected === peer && messageInput.value === text) messageInput.value = '';
  }
  render();
  if (selected === peer) messageInput.focus();
});

void refresh();
setInterval(() => {
  if (!busy && document.visibilityState === 'visible') void refresh();
}, 900);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  unread.delete(selected);
  render();
  void refresh();
});
