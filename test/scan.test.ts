// `scan` (D-68): an input typed or scanned (a scanner's keystrokes, the camera where the browser reads barcodes). On a value it
// covers every command input of that value; on an input, that input. Only the UI manifest changes: the server checks the value.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = ({ sku = 'scan "ean_13", "code_128"', note = 'String scan "qr_code"', extra = '' } = {}) => `context Stock
value Sku: String (length 8..14, pattern "^[0-9]+$") ${sku} en "SKU"
value Lot: String (length 1..30)
aggregate Bin {
  sku: Sku
  lot: Lot?
  note: String?
  scanned: Int
  states Counted initial
  event Counted { sku: Sku  lot: Lot?  note: String?  -> Counted }
}
command CountBin creates Bin {
  sku: Sku
  lot: Lot?
  note: ${note}
  emits Counted from input
}
role Clerk { can execute CountBin  can read Bin }
${extra}`;

const load = (text: string) => loadTexts([{ path: 'stock.tarol', text }]);
const errors = async (text: string) => (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
const ui = async (text: string) => generateUi((await load(text)).model);

describe('scan', () => {
    it('hints a scanned input and lists its formats, from its value or its own scan', async () => {
        expect(await errors(model())).toEqual([]);
        const m = JSON.parse((await ui(model())).get('tarol-ui.json')!);
        expect(m.hints).toEqual({ countBin: { note: 'scan', sku: 'scan' } });
        expect(m.scans).toEqual({ countBin: { note: { formats: ['qr_code'] }, sku: { formats: ['code_128', 'ean_13'] } } });
    });

    it('takes a scan without formats as every format', async () => {
        const m = JSON.parse((await ui(model({ sku: 'scan', note: 'String' }))).get('tarol-ui.json')!);
        expect(m.scans).toEqual({ countBin: { sku: { formats: [] } } });
    });

    it('carries the formats into screens.ts and the app', async () => {
        const screens = (await ui(model())).get('screens.ts')!;
        expect(screens).toContain('export const scans = {');
        expect(screens).toContain('hints, scans, errorFields');
    });

    it('writes the same manifest and screens.ts as before for a model without scan', async () => {
        const files = await ui(model({ sku: '', note: 'String' }));
        expect(JSON.parse(files.get('tarol-ui.json')!)).not.toHaveProperty('scans');
        expect(files.get('screens.ts')).not.toContain('scans');
        expect(files.get('screens.ts')).toContain('hints, errorFields');
    });

    it('changes no C#: the server checks the value as before', async () => {
        const net = async (text: string) => [...generateNet((await load(text)).model)].filter(([p]) => !p.endsWith('.json'));
        expect(await net(model())).toEqual(await net(model({ sku: '', note: 'String' })));
    });

    it('keeps scan usable as a name', async () => {
        expect(await errors(model({ extra: 'aggregate Scanner { scan: String  event Done { scan: String } }' }))).toEqual([]);
    });

    it('refuses a format the camera does not know, and one named twice', async () => {
        expect(await errors(model({ sku: 'scan "ean13"' }))).toEqual([
            'Sku: scan "ean13" is no barcode format; one of aztec, codabar, code_128, code_39, code_93, data_matrix, ean_13, ean_8, itf, pdf417, qr_code, upc_a, upc_e, or none for every format'
        ]);
        expect(await errors(model({ note: 'String scan "qr_code", "qr_code"' }))).toEqual(['CountBin.note: scan "qr_code" is named twice']);
    });

    it('refuses scan on a value or input that is no text, and on a list', async () => {
        expect(await errors(model({ extra: 'value Count: Int scan' }))).toEqual(['Count: scan reads a barcode as text; the value\'s type is String, not Int']);
        expect(await errors(model({ note: 'Int scan' }))).toContain('CountBin.note: scan reads one barcode as text; the input is a String or a value of String, not Int');
        expect(await errors(model({ note: 'List<Sku> scan' }))).toContain('CountBin.note: scan reads one barcode as text; the input is a String or a value of String, not List<Sku>');
    });

    it('refuses scan outside a command input, and twice for one input', async () => {
        expect(await errors(model().replace('scanned: Int', 'scanned: String scan'))).toEqual([
            'scanned: scan belongs to a command\'s input (or to its value: value Code: String scan); a form never asks for this field'
        ]);
        expect(await errors(model().replace('creates Bin {\n  sku: Sku', 'creates Bin {\n  sku: Sku scan'))).toEqual([
            'CountBin.sku: Sku says scan already; drop scan here, or move it to the inputs that need it'
        ]);
    });
});
