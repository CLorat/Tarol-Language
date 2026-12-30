// Two lists compared with == or != (skip when tags == input.tags): C#'s == on IReadOnlyList<T> asks whether both are the same
// object, which a list bound from a request never is, so the skip never held. The generator compares the elements, in order.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Notes
aggregate Note {
  tags: List<String>
  numbers: List<Int>
  event Written { tags: List<String>  numbers: List<Int> }
  event Tagged { tags: List<String> }
  error Same conflict en "The same tags."
}
command WriteNote creates Note { tags: List<String>  numbers: List<Int>  emits Written from input }
command TagNote on Note {
  tags: List<String>
  skip when tags == input.tags
  emits Tagged from input
}
command RetagNote on Note {
  tags: List<String>
  guard changed: tags != input.tags raises Same
  emits Tagged from input
}
command TagShortNote on Note {
  tags: List<String>
  skip when filter(tags, t => t != "") != input.tags
  emits Tagged from input
}
role Writer { can execute WriteNote, TagNote, RetagNote, TagShortNote }
`;

async function load(replace?: [string, string]) {
    return loadTexts([{ path: 'notes.tarol', text: replace ? model.replace(replace[0], replace[1]) : model }]);
}

describe('two lists compared', () => {
    it('compares the elements in order, never the two objects', async () => {
        const r = await load();
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const file = generateNet(r.model).get('Notes')!.files.get('Notes/Note.Aggregate.cs')!;
        expect(file).toContain('if (Tags.SequenceEqual(tags))\n            return Result.Success();');
        // a guard fails on the negated condition
        expect(file).toContain('if (Tags.SequenceEqual(tags))\n            return Error.Conflict(NoteErrors.Same);');
        expect(file).toContain('if (!Tags.Where(t => t != "").ToList().SequenceEqual(tags))\n            return Result.Success();');
        // fails with the output before: a reference comparison of the state's list and the input's
        expect(file).not.toMatch(/Tags [!=]= tags/);
    });

    it('refuses lists of different elements', async () => {
        const r = await load(['skip when tags == input.tags', 'skip when numbers == input.tags']);
        expect(r.diagnostics.map(d => d.message)).toContainEqual(expect.stringContaining('compares List<Int> with List<String>'));
    });
});
