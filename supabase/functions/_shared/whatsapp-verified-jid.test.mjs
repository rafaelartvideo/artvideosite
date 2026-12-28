import test from "node:test";
import assert from "node:assert/strict";
import { directWhatsAppJid, verifiedAlternateJid } from "./whatsapp-verified-jid.mjs";
const lid="123456789012345@lid", pn="5511991234567@s.whatsapp.net";
test("normalizes string and object direct JIDs without interpreting LID digits",()=>{
  assert.equal(directWhatsAppJid(lid),lid);
  assert.equal(directWhatsAppJid({User:"123456789012345",Server:"lid",Device:1}),lid);
  assert.equal(directWhatsAppJid({user:"5511991234567",server:"s.whatsapp.net"}),pn);
  assert.equal(directWhatsAppJid("5511991234567"),"");
  assert.equal(directWhatsAppJid({User:"123456789012345",Server:"g.us"}),"");
});
test("accepts exact opposite JID in both directions and ignores empty fields",()=>{
  assert.equal(verifiedAlternateJid({ChatAlt:{},SenderAlt:{User:"5511991234567",Server:"s.whatsapp.net"}},lid,false),pn);
  assert.equal(verifiedAlternateJid({ChatAlt:lid},pn,true),lid);
  assert.equal(verifiedAlternateJid({ChatAlt:pn,SenderAlt:pn},lid,false),pn);
});
test("never trusts own SenderAlt or conflicting peer JIDs",()=>{
  assert.equal(verifiedAlternateJid({SenderAlt:pn},lid,true),"");
  assert.equal(verifiedAlternateJid({ChatAlt:pn,SenderAlt:"5511998765432@s.whatsapp.net"},lid,false),"");
  assert.equal(verifiedAlternateJid({ChatAlt:lid},lid,false),"");
  assert.equal(verifiedAlternateJid({ChatAlt:"1234567890@g.us"},lid,false),"");
});
