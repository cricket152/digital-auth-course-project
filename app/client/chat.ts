import { createHash, randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { isChatUsername, readSecureFrame } from '../protocol/chat-wire.ts';
import {
  deliveryCiphertextLimit, deliveryPlaintextLimit, fileChunkCount, fileChunkSize, fileSizeLimit,
  groupIdPattern, readMessagePart,
} from '../protocol/delivery.ts';
import type { Delivery, DeliveryGroup, GroupLabel, MessagePart, SealedMessage, Sticker } from '../protocol/delivery.ts';
import type { Message, openHistory } from './history.ts';
import { openSecureSessions } from './secure-session.ts';

type ChatState = { phase: 'offline' | 'connecting' | 'online' | 'rejected'; detail: string; messages: Message[] };
type Receipt = { result: string; to?: string };
type Content = { kind: 'text'; text: string } | { kind: 'sticker'; sticker: Sticker } |
  { kind: 'file'; name: string; data: Buffer };
type Transfer = { name: string; size: number; expires: number; message: Message; chunks: Buffer[] };
type Client = {
  state: ChatState;
  socket?: WebSocket;
  secure?: ReturnType<typeof openSecureSessions>;
  outgoing: Map<string, Message>;
  receipts: Map<string, (receipt: Receipt) => void>;
  transfers: Map<string, Transfer>;
};

export function openClients(
  origin: string, ca: Buffer, privateKey: (id: string) => Buffer, onChange?: () => void,
  history?: ReturnType<typeof openHistory>,
) {
  const chatUrl = origin.replace('https:', 'wss:') + '/chat';
  function dial(key: Buffer, certificate: string) {
    return new WebSocket(chatUrl, { ca, cert: certificate, key, origin, handshakeTimeout: 4000 });
  }

  const clients = new Map<string, Client>();
  function actor(username: string): Client {
    let client = clients.get(username);
    if (!client) {
      client = {
        state: { phase: 'offline', detail: '', messages: history?.messages() ?? [] },
        outgoing: new Map(), receipts: new Map(), transfers: new Map(),
      };
      clients.set(username, client);
    }
    return client;
  }

  function rememberMessage(client: Client, message: Message, data?: Buffer) {
    if (client.state.messages.some(({ id }) => id === message.id)) return;
    const removed = history?.put(message, data);
    client.state.messages.push(message);
    if (removed?.length) {
      const expired = new Set(removed);
      client.state.messages = client.state.messages.filter(({ id }) => !expired.has(id));
    } else if (!history && client.state.messages.length > 40) {
      client.state.messages.shift();
    }
  }

  function expireTransfers(client: Client) {
    const now = Date.now();
    for (const [id, transfer] of client.transfers) {
      if (transfer.expires <= now) client.transfers.delete(id);
    }
  }

  function receivePart(client: Client, from: string, to: string, frame: SealedMessage, part: MessagePart, group?: GroupLabel) {
    const id = createHash('sha256').update([from, to, group?.id ?? '', part.id].join('/')).digest('hex').slice(0, 32);
    const message: Message = {
      id, from, to, text: '', time: new Date().toISOString(), kind: part.kind, group,
      sequence: frame.sequence, ciphertextPreview: frame.ciphertext.slice(0, 80),
    };
    if (part.kind === 'text') {
      rememberMessage(client, { ...message, text: part.text });
      return;
    }
    if (part.kind === 'sticker') {
      rememberMessage(client, { ...message, text: '表情', sticker: part.sticker });
      return;
    }
    expireTransfers(client);
    const key = from + '/' + id;
    if (part.index === 0) {
      const reserved = [...client.transfers.values()].reduce((size, file) => size + file.size, 0);
      if (client.transfers.size >= 12 || reserved + part.size > 4 * fileSizeLimit) return;
      const { name, size } = part;
      client.transfers.set(key, {
        name, size, expires: Date.now() + 60_000, chunks: [],
        message: { ...message, text: name, attachment: { id, name, size } },
      });
    }
    const transfer = client.transfers.get(key);
    if (!transfer || transfer.chunks.length !== part.index || transfer.name !== part.name || transfer.size !== part.size) return;
    transfer.chunks.push(Buffer.from(part.data, 'base64url'));
    if (transfer.chunks.length === fileChunkCount(part.size)) {
      client.transfers.delete(key);
      rememberMessage(client, transfer.message, Buffer.concat(transfer.chunks, transfer.size));
    }
  }

  function detach(client: Client, phase: ChatState['phase'], detail: string) {
    const socket = client.socket;
    client.socket = undefined;
    client.secure?.close();
    client.secure = undefined;
    client.outgoing.clear();
    client.transfers.clear();
    for (const settle of client.receipts.values()) settle({ result: 'closed' });
    client.state.phase = phase;
    client.state.detail = detail;
    socket?.terminate();
    onChange?.();
  }

  function dropPeer(client: Client, peer: string) {
    client.secure?.forget(peer);
    for (const id of client.outgoing.keys()) {
      if (id.startsWith(peer + '/')) client.outgoing.delete(id);
    }
    for (const id of client.transfers.keys()) {
      if (id.startsWith(peer + '/')) client.transfers.delete(id);
    }
  }

  function relayPart(client: Client, socket: WebSocket, packets: Delivery['packets'], group?: string) {
    return new Promise<void>((resolve, reject) => {
      const id = randomBytes(16).toString('hex');
      function settle({ result, to }: Receipt) {
        if (!client.receipts.delete(id)) return;
        clearTimeout(timer);
        if (result === 'relayed') {
          resolve();
          return;
        }
        const peer = isChatUsername(to) ? to : '对方';
        const failures: Record<string, string> = {
          group_changed: '群成员有变化，请刷新后重试。',
          peer_offline: peer + ' 已离线，发送未完成。',
          peer_busy: peer + ' 的连接正忙，请稍后重试。',
          closed: '连接已断开，发送未完成。',
          timeout: '中转确认超时，请先检查连接状态。',
        };
        reject(new Error(Object.hasOwn(failures, result) ? failures[result] : '中转未接受这条消息。'));
      }
      const timer = setTimeout(() => settle({ result: 'timeout' }), 5000).unref();
      client.receipts.set(id, settle);
      socket.send(JSON.stringify({ type: 'sealed_delivery', id, group, packets }), (error) => {
        if (error) settle({ result: 'closed' });
      });
    });
  }

  return {
    state(username: string) {
      const client = actor(username);
      expireTransfers(client);
      return { ...client.state, secure: client.secure?.view() ?? {} };
    },
    online: () => [...clients].filter(([, client]) => client.state.phase === 'online').map(([user]) => user),
    connect(request: { username: string; pem: string | null; id: string }): void {
      const { username, pem, id } = request;
      const client = actor(username);
      if (!pem || client.socket) return;
      const key = privateKey(id);
      const secure = openSecureSessions(username, pem, key, ca, (to, frame) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'secure', to, frame }));
      });
      const socket = dial(key, pem);
      client.socket = socket;
      client.secure = secure;
      client.state.phase = 'connecting';
      client.state.detail = '正在进行双向 TLS 握手';

      socket.on('unexpected-response', (_request, response) => {
        response.resume();
        if (client.socket === socket) detach(client, 'rejected', response.statusCode === 403
          ? '证书接入被拒绝（HTTP 403）' : '聊天接入失败（HTTP ' + response.statusCode + '）');
      });
      socket.on('error', () => {
        if (client.socket === socket) detach(client, 'rejected', '双向 TLS 连接失败');
      });
      socket.on('close', (code) => {
        if (client.socket !== socket) return;
        const details = {
          4003: '管理员已停用证书，现有聊天连接已关闭。',
          4004: '证书已过期，聊天连接已关闭。请申请新证书。',
        } as Record<number, string>;
        detach(client, 'offline', details[code] ?? '连接已关闭');
      });
      socket.on('message', (data) => {
        if (client.socket !== socket) return;
        try {
          const message = JSON.parse(data.toString());
          if (message.type === 'ready' && message.user === username) {
            client.state.phase = 'online';
            client.state.detail = '证书验证和账号绑定通过';
          } else if (message.type === 'secure' && isChatUsername(message.from)) {
            const delivered = message.delivery === true;
            const frame = readSecureFrame(message.frame, delivered ? deliveryCiphertextLimit : undefined);
            if (!frame) return;
            const text = secure.receive(message.from, frame, message.certificate, delivered ? deliveryPlaintextLimit : undefined);
            if (frame.kind === 'ciphertext' && text !== undefined) {
              if (delivered) {
                const group = message.group as GroupLabel | undefined;
                if (group !== undefined && (!group || typeof group.id !== 'string' ||
                    !groupIdPattern.test(group.id) || typeof group.name !== 'string')) return;
                const part = readMessagePart(text, group?.id);
                if (part) receivePart(client, message.from, username, frame, part, group);
                return;
              }
              if (text.startsWith('\u0001g')) {
                client.state.detail = '对方需要更新客户端后再发送群消息。';
                return;
              }
              rememberMessage(client, {
                id: randomBytes(16).toString('hex'), from: message.from, to: username, text, time: new Date().toISOString(),
                sequence: frame.sequence, ciphertextPreview: frame.ciphertext.slice(0, 80),
              });
            }
          } else if (message.type === 'delivery_result' && typeof message.result === 'string') {
            client.receipts.get(message.id)?.({ result: message.result, to: message.to });
          } else if (message.type === 'sealed_sent') {
            const id = [message.to, message.id, message.sequence].join('/');
            const sent = client.outgoing.get(id);
            if (sent) {
              client.outgoing.delete(id);
              rememberMessage(client, sent);
            }
          } else if (message.type === 'peer_left' && isChatUsername(message.user)) {
            dropPeer(client, message.user);
          } else if (message.type === 'error') {
            if (message.code === 'peer_offline' && isChatUsername(message.to)) dropPeer(client, message.to);
            client.state.detail = message.code === 'peer_offline' ? '对方未连接' : '消息未发出';
          }
        } catch (error) {
          client.state.detail = error instanceof Error
            && ['缺少对端证书', '对端证书校验失败', '对端临时公钥签名无效', '密文完整性校验失败，消息已拒绝'].includes(error.message)
            ? error.message : '安全会话校验失败';
        } finally {
          onChange?.();
        }
      });
      onChange?.();
    },
    probe(id: string, certificate: string) {
      return new Promise<{ stage: 'connection' | 'application'; status: number | null; code: string }>((resolve) => {
        const socket = dial(privateKey(id), certificate);
        socket.once('unexpected-response', (_request, response) => {
          resolve({ stage: 'application', status: response.statusCode ?? null, code: 'http_response' });
          response.resume();
          socket.terminate();
        });
        socket.once('open', () => {
          resolve({ stage: 'application', status: 101, code: 'unexpected_admission' });
          socket.close();
        });
        socket.once('error', (error: NodeJS.ErrnoException) => {
          resolve({ stage: 'connection', status: null, code: error.code ?? 'connection_error' });
        });
      });
    },
    disconnect(username: string, detail: string) {
      detach(actor(username), 'offline', detail);
    },
    negotiate(username: string, to: string): boolean {
      const client = actor(username);
      if (client.state.phase !== 'online' || client.socket?.readyState !== WebSocket.OPEN || !client.secure) return false;
      client.secure.start(to);
      onChange?.();
      return true;
    },
    send(username: string, to: string, text: string, corruptTag = false): boolean {
      const client = actor(username);
      if (client.state.phase !== 'online' || client.socket?.readyState !== WebSocket.OPEN ||
          client.outgoing.size >= 40) return false;
      const frame = client.secure?.send(to, text, corruptTag);
      if (!frame) return false;
      if (!corruptTag) {
        client.outgoing.set([to, frame.id, frame.sequence].join('/'), {
          id: randomBytes(16).toString('hex'), from: username, to, text, time: new Date().toISOString(), sequence: frame.sequence,
          ciphertextPreview: frame.ciphertext.slice(0, 80),
        });
      }
      return true;
    },
    async sendContent(username: string, target: string | DeliveryGroup, content: Content): Promise<number> {
      const client = actor(username);
      const { socket, secure } = client;
      if (client.state.phase !== 'online' || socket?.readyState !== WebSocket.OPEN || !secure) {
        throw new Error('请先持证连接。');
      }
      const group = typeof target === 'string' ? undefined : { id: target.id, name: target.name };
      const recipients = typeof target === 'string' ? [target] : target.members.filter((member) => member !== username);
      if (!recipients.length) throw new Error('群内还没有其他成员。');
      const sessions = secure.view();
      if (recipients.some((member) => !Object.hasOwn(sessions, member) || sessions[member].phase !== 'ready')) {
        throw new Error(group ? '请先完成与所有群成员的会话密钥协商。' : '请先与对方协商会话密钥。');
      }
      const id = randomBytes(16).toString('hex');
      const header = { id, group: group?.id };
      let first: SealedMessage | undefined;
      async function send(part: MessagePart) {
        if (client.socket !== socket || socket?.readyState !== WebSocket.OPEN || !secure) {
          throw new Error('连接已断开，发送未完成。');
        }
        const payload = JSON.stringify(part);
        const packets = recipients.map((to) => {
          const frame = secure.seal(to, payload);
          if (!frame) throw new Error(to + ' 的会话已断开，请重新协商。');
          return { to, frame };
        });
        first ??= packets[0].frame;
        await relayPart(client, socket, packets, group?.id);
      }
      if (content.kind === 'file') {
        const { name, data } = content;
        const size = data.length;
        for (let index = 0; index < fileChunkCount(size); index++) {
          const offset = index * fileChunkSize;
          await send({
            ...header, kind: 'file', name, size, index, data: data.subarray(offset, offset + fileChunkSize).toString('base64url'),
          });
        }
      } else {
        await send({ ...header, ...content });
      }
      if (!first) throw new Error('中转未确认消息。');
      rememberMessage(client, {
        id, from: username, to: typeof target === 'string' ? target : 'group:' + target.id,
        text: content.kind === 'file' ? content.name : content.kind === 'sticker' ? '表情' : content.text,
        kind: content.kind, time: new Date().toISOString(), group, recipients: group ? recipients.length : undefined,
        sequence: first.sequence, ciphertextPreview: first.ciphertext.slice(0, 80),
        ...(content.kind === 'file' ? { attachment: { id, name: content.name, size: content.data.length } } : {}),
        ...(content.kind === 'sticker' ? { sticker: content.sticker } : {}),
      }, content.kind === 'file' ? content.data : undefined);
      onChange?.();
      return recipients.length;
    },
  };
}
