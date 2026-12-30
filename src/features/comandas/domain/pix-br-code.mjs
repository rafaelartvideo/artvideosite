// "Pix copia e cola" estático com valor (BR Code EMV, padrão do Banco Central), montado a partir da
// chave do restaurante. Não confirma pagamento: quem confere o recebimento é um funcionário.

const field = (id, value) => `${id}${String(value.length).padStart(2, "0")}${value}`;

const plain = (text, max) => String(text ?? "")
  .normalize("NFD")
  .replace(/[̀-ͯ]/g, "")
  .replace(/[^A-Za-z0-9 .\-]/g, "")
  .trim()
  .slice(0, max)
  .trim();

export function crc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function buildPixBrCode({ key, merchantName, city, amountCents, txid }) {
  const pixKey = String(key ?? "").trim();
  const name = plain(merchantName, 25);
  const town = plain(city, 15);
  if (!pixKey || pixKey.length > 77 || /[^\x20-\x7e]/.test(pixKey)) return null;
  if (!name || !town) return null;
  if (amountCents != null && !(Number.isInteger(amountCents) && amountCents > 0)) return null;
  const reference = plain(txid, 25).replace(/[^A-Za-z0-9]/g, "") || "***";
  const payload = [
    field("00", "01"),
    field("26", field("00", "br.gov.bcb.pix") + field("01", pixKey)),
    field("52", "0000"),
    field("53", "986"),
    amountCents == null ? "" : field("54", (amountCents / 100).toFixed(2)),
    field("58", "BR"),
    field("59", name),
    field("60", town),
    field("62", field("05", reference)),
    "6304",
  ].join("");
  return payload + crc16(payload);
}
