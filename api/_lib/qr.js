// QR code helpers for the registration confirmation email and the
// confirmation page. The QR encodes the staff check-in URL carrying
// "<reference>.<qr_token>"; the token is an HMAC of the reference
// (see tokens.js) and only validates inside a signed-in staff session.
import QRCode from 'qrcode';

export function buildCheckinUrl(reference, qrToken) {
  return `https://www.soli-ways.online/checkin?t=${reference}.${qrToken}`;
}

export async function qrPngBuffer(checkinUrl) {
  return QRCode.toBuffer(checkinUrl, { width: 512, margin: 2 });
}
