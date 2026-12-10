// Vercel Serverless Function: 알리고(Aligo) SMS / LMS / MMS 직접 발송 프록시
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const cfg = body.config || {};
    if (!cfg.apiKey || !cfg.userId || !cfg.senderPhone) {
      return res.status(400).json({ ok: false, error: '알리고 API Key, User ID, 발신번호가 설정되지 않았습니다.' });
    }

    const phones = (body.phones || [])
      .map(p => String(p).replace(/[^0-9]/g, ''))
      .filter(Boolean);

    if (phones.length === 0) {
      return res.status(400).json({ ok: false, error: '유효한 수신 번호가 없습니다.' });
    }

    const message = String(body.message || '');
    const byteLen = Buffer.byteLength(message, 'euckr');
    const hasImage = !!(body.image && body.image.dataUrl);
    const msgType = hasImage ? 'MMS' : (byteLen > 90 ? 'LMS' : 'SMS');

    const form = new FormData();
    form.append('key', String(cfg.apiKey));
    form.append('user_id', String(cfg.userId));
    form.append('sender', String(cfg.senderPhone).replace(/[^0-9]/g, ''));
    form.append('receiver', phones.join(','));
    form.append('msg', message);
    form.append('msg_type', msgType);
    form.append('testmode_yn', cfg.testMode === false ? 'N' : 'Y');

    if (msgType !== 'SMS') {
      form.append('title', '주일온 주보·안내');
    }

    if (hasImage) {
      const m = String(body.image.dataUrl).match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        const mimeType = m[1];
        const buf = Buffer.from(m[2], 'base64');
        const blob = new Blob([buf], { type: mimeType });
        form.append('image', blob, body.image.name || 'bulletin.png');
      }
    }

    const aligoRes = await fetch('https://apis.aligo.in/send/', {
      method: 'POST',
      body: form
    });
    const parsed = await aligoRes.json();

    if (Number(parsed.result_code) === 1) {
      return res.status(200).json({
        ok: true,
        message: `${phones.length}명에게 ${msgType} 발송 요청 완료${cfg.testMode === false ? '' : ' (테스트 모드)'}`,
        detail: parsed
      });
    }
    return res.status(200).json({
      ok: false,
      error: parsed.message || '알리고 API 응답 오류',
      detail: parsed
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || '서버 발송 오류' });
  }
}
