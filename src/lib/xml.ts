import xml2js from 'xml2js';

const parser = new xml2js.Parser({ explicitArray: false, trim: true });
const builder = new xml2js.Builder({ headless: true, renderOpts: { pretty: false } });

export async function parseXml<T = Record<string, unknown>>(xml: string): Promise<T> {
  return parser.parseStringPromise(xml) as Promise<T>;
}

export function buildXml(obj: Record<string, unknown>): string {
  return builder.buildObject(obj);
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
