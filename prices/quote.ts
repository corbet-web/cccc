import {visibleText} from './extract.ts';

/**
 * Wording on a manufacturer's product page that says there is no public price and where buyers go instead. Ordered by
 * strength; the first hit is the evidence. Generic "contact us" is not evidence: every site has it.
 */
const PHRASES: RegExp[] = [
  /\b(?:request|get|ask for|obtain)\s+(?:a\s+|an\s+)?(?:price\s+)?(?:quote|quotation|pricing|price)\b/i,
  /\bprice\s+(?:on|upon)\s+request\b/i,
  /\bcall\s+for\s+(?:price|pricing)\b/i,
  /\bcontact\s+(?:our\s+|the\s+)?(?:sales(?:\s+team)?|a\s+sales\s+representative)\b/i,
  /\b(?:pricing|price)\s+(?:information\s+)?(?:is\s+)?available\s+(?:from|through|via|upon)\b/i,
  /\bwhere\s+to\s+buy\b/i,
  /\bhow\s+to\s+buy\b/i,
  /\bfind\s+(?:a\s+|an\s+|your\s+)?(?:local\s+)?(?:authorized\s+)?(?:reseller|dealer|distributor|retailer|partner|integrator)s?\b/i,
  /\bbuy\s+(?:it\s+)?(?:from|through)\s+(?:an?\s+)?(?:authorized\s+)?(?:reseller|dealer|distributor)s?\b/i,
  /\b(?:authorized\s+)?(?:resellers?|dealers?|distributors?)\s+(?:locator|list|network)\b/i,
  /\btalk\s+to\s+(?:our\s+)?sales\b/i,
  /\bfind\s+a\s+channel\b/i,
  /\bpurchase\s+form\b/i,
  /\b(?:send|submit)\s+(?:an?\s+|your\s+)?(?:online\s+)?(?:inquiry|enquiry)\b/i,
  /\b(?:online\s+)?(?:inquiry|enquiry)\s+now\b/i,
  /(?:^|\n)[ \t]*(?:inquiry|enquiry)[ \t]*(?=\n|$)/i,
  /\bdistributors?\s*(?:&|and)\s*resellers?\b/i,
];
/** A sales mailbox on the page: the only purchasing path some manufacturers show. */
const SALES_MAILBOX = /\b(?:sales|sale|inquiry|enquiry|export|orders?)@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/i;
export interface QuoteEvidence {phrase: string; kind: 'wording' | 'contact'}
/** The first piece of dealer-or-quote wording in a page's visible text, or null. */
export function quoteEvidence(html: string): QuoteEvidence | null {
  const text = visibleText(html);
  for (const phrase of PHRASES) {
    const match = phrase.exec(text);
    if (match) return {phrase: match[0].replace(/\s+/g, ' ').trim(), kind: 'wording'};
  }
  const mailbox = SALES_MAILBOX.exec(text);
  return mailbox ? {phrase: mailbox[0], kind: 'contact'} : null;
}
