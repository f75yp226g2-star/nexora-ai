/**
 * Conservative detection of "make me a picture" requests, so they can go to the image
 * model without the user toggling image mode. Only clear, leading commands match;
 * questions about images ("how do I draw…", "describe this image") do not.
 */
const PATTERNS: RegExp[] = [
  // English
  /^(please\s+|can you\s+|could you\s+)?(generate|create|make|draw|paint|render|design|produce)\s+(me\s+|us\s+)?(an?\s+|the\s+|some\s+)?((\w+\s+){0,3})(image|picture|photo|drawing|illustration|painting|logo|poster|wallpaper|portrait)s?\b/i,
  /^(please\s+)?draw\s+\S/i,
  // Arabic
  /^(من فضلك\s+|لو سمحت\s+)?(ارسم|أرسم|ارسمي|ارسملي)\s*\S/,
  /^(من فضلك\s+|لو سمحت\s+)?(أنشئ|انشئ|اصنع|إصنع|ولّد|ولد|كوّن|كون|صمم|صمّم|اعمل|سوي)\s+(لي\s+)?(صورة|صوره|رسمة|رسمه|رسم|لوحة|شعار|خلفية)/,
  // Spanish / Portuguese / French / German / Turkish
  /^(por favor\s+)?(genera|crea|dibuja|gere|crie|desenhe)\s+(me\s+)?(una?\s+|um\s+)?(imagen|imagem|foto|ilustración|ilustração|dibujo|desenho)/i,
  /^(dessine|génère|genere|crée|cree)\s+(moi\s+|-moi\s+)?(une?\s+)?(image|photo|illustration|dessin)?/i,
  /^(erstelle|generiere|zeichne|male)\s+(mir\s+)?(ein(e|en)?\s+)?(bild|foto|illustration|zeichnung)?/i,
  /^(bir\s+)?(resim|görsel|fotoğraf)\s+(oluştur|çiz|üret)/i,
];

export function isImageRequest(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 1500 || t.endsWith("?") || t.endsWith("؟")) return false;
  return PATTERNS.some((re) => re.test(t));
}
