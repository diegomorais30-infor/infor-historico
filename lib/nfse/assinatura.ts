import { SignedXml } from "xml-crypto";

// Assinatura XMLDSig da DPS: envelopada, referência ao Id do infDPS,
// RSA-SHA256 e canonicalização C14N. A <Signature> fica logo depois do </infDPS>.
export function assinarDps(xml: string, chavePem: string, certPem: string): string {
  const alvo = "//*[local-name(.)='infDPS']";
  const sig = new SignedXml({
    privateKey: chavePem,
    publicCert: certPem,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
  });
  sig.addReference({
    xpath: alvo,
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"],
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
  });
  sig.computeSignature(xml, { location: { reference: alvo, action: "after" } });
  return sig.getSignedXml();
}
