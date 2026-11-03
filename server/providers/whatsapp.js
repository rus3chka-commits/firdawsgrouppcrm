// WhatsApp Business Platform (Cloud API) — только официальный API.
// Неофициальные шлюзы и эмуляция WhatsApp Web не используются: за них номер блокируют.
const config = require('../config');
const meta = require('./meta');

const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker', 'voice'];

function isConfigured() { return !!(config.whatsapp.phoneNumberId && config.whatsapp.accessToken); }

// Разбор webhook: входящие сообщения и статусы доставки исходящих
function parseWebhook(body) {
  const messages = [];
  const statuses = [];
  if (!body || body.object !== 'whatsapp_business_account') return { messages, statuses };
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      if (change.field !== 'messages') continue;
      const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile && c.profile.name]));
      for (const m of v.messages || []) {
        const attachments = [];
        let text = '';
        if (m.type === 'text') text = (m.text && m.text.body) || '';
        else if (MEDIA_TYPES.includes(m.type) && m[m.type]) {
          const media = m[m.type];
          attachments.push({ type: m.type, media_id: media.id, mime_type: media.mime_type, name: media.filename || null });
          text = media.caption || '';
        } else if (m.type === 'location' && m.location) {
          text = `📍 ${m.location.name || ''} ${m.location.latitude},${m.location.longitude}`.trim();
        } else if (m.type === 'button' && m.button) text = m.button.text || '';
        else if (m.type === 'interactive' && m.interactive) {
          const r = m.interactive.button_reply || m.interactive.list_reply || {};
          text = r.title || '';
        } else text = `[${m.type}]`;
        // Click-to-WhatsApp: клиент пришёл из рекламы или поста
        const ref = m.referral ? {
          ad_id: m.referral.source_type === 'ad' ? m.referral.source_id : undefined,
          post_url: m.referral.source_url || undefined,
          post_type: m.referral.source_type === 'post' ? 'post' : undefined,
          ad_title: m.referral.headline || undefined,
          ctwa_clid: m.referral.ctwa_clid || undefined
        } : null;
        messages.push({
          waId: m.from, name: names[m.from] || null, externalId: m.id, text, attachments,
          at: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : null, referral: ref
        });
      }
      for (const s of v.statuses || []) statuses.push({ externalId: s.id, status: s.status });
    }
  }
  return { messages, statuses };
}

async function sendText(waId, text) {
  if (!isConfigured()) throw new Error('WhatsApp не подключён: заполните WHATSAPP_PHONE_NUMBER_ID и WHATSAPP_ACCESS_TOKEN в .env');
  const data = await meta.graph('POST', `${config.whatsapp.phoneNumberId}/messages`, {
    token: config.whatsapp.accessToken,
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: String(waId).replace(/\D/g, ''), type: 'text', text: { preview_url: true, body: text } }
  });
  return { externalId: data.messages && data.messages[0] && data.messages[0].id };
}

// Медиафайл: сначала получаем временную ссылку, потом скачиваем с токеном
async function fetchMedia(mediaId) {
  const info = await meta.graph('GET', mediaId, { token: config.whatsapp.accessToken });
  const res = await meta.download(info.url, config.whatsapp.accessToken);
  return { res, mime: info.mime_type };
}

module.exports = { isConfigured, parseWebhook, sendText, fetchMedia };
