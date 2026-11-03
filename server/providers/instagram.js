// Instagram Direct через официальный Instagram Messaging API (Meta Graph API).
// Нужны бизнес-аккаунт Instagram, привязанный к странице Facebook, и приложение в Meta for Developers.
const config = require('../config');
const meta = require('./meta');

function isConfigured() { return !!(config.instagram.pageId && config.instagram.pageAccessToken); }

// Откуда пришёл клиент: реклама, пост, рилс, ответ на сторис
function sourceFrom(m) {
  const ref = (m.message && m.message.referral) || m.referral || null;
  const out = {};
  if (ref) {
    if (ref.ad_id) out.ad_id = ref.ad_id;
    if (ref.ads_context_data) {
      out.ad_title = ref.ads_context_data.ad_title;
      if (ref.ads_context_data.post_id) out.post_id = ref.ads_context_data.post_id;
    }
    if (ref.ref) out.campaign = ref.ref;
    if (ref.source) out.referral_source = ref.source;
  }
  for (const a of (m.message && m.message.attachments) || []) {
    if (a.type === 'ig_reel' || a.type === 'reel') { out.post_type = 'reel'; out.post_url = a.payload && a.payload.url; }
    else if (a.type === 'share' || a.type === 'ig_post') { out.post_type = 'post'; out.post_url = a.payload && a.payload.url; }
    else if (a.type === 'story_mention') out.post_type = 'story';
  }
  if (m.message && m.message.reply_to && m.message.reply_to.story) {
    out.post_type = 'story';
    out.post_url = m.message.reply_to.story.url;
  }
  return Object.keys(out).length ? out : null;
}

function parseWebhook(body) {
  const messages = [];
  if (!body || (body.object !== 'instagram' && body.object !== 'page')) return { messages };
  for (const entry of body.entry || []) {
    for (const m of entry.messaging || []) {
      if (!m.message || !m.sender) continue;
      // Эхо собственных сообщений аккаунта (в том числе отправленных из приложения Instagram)
      const echo = !!m.message.is_echo || (config.instagram.accountId && m.sender.id === config.instagram.accountId);
      const attachments = (m.message.attachments || []).map((a) => ({ type: a.type, url: a.payload && a.payload.url }));
      messages.push({
        igsid: echo ? m.recipient.id : m.sender.id,
        echo,
        externalId: m.message.mid,
        text: m.message.text || '',
        attachments,
        at: m.timestamp ? new Date(Number(m.timestamp)).toISOString() : null,
        referral: sourceFrom(m)
      });
    }
  }
  return { messages };
}

async function sendText(igsid, text) {
  if (!isConfigured()) throw new Error('Instagram не подключён: заполните INSTAGRAM_PAGE_ID и INSTAGRAM_PAGE_ACCESS_TOKEN в .env');
  const data = await meta.graph('POST', `${config.instagram.pageId}/messages`, {
    token: config.instagram.pageAccessToken,
    body: { recipient: { id: igsid }, messaging_type: 'RESPONSE', message: { text } }
  });
  return { externalId: data.message_id };
}

// Имя и username клиента (если Meta отдаёт для этого пользователя)
async function getProfile(igsid) {
  if (!isConfigured()) return null;
  try {
    return await meta.graph('GET', igsid, { token: config.instagram.pageAccessToken, query: { fields: 'name,username' } });
  } catch (e) { return null; }
}

module.exports = { isConfigured, parseWebhook, sendText, getProfile };
