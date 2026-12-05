// List values in a model's tests (Tarol-Atlas's catalogue: a vendor's roles, a certificate's components).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Shop
enum Role: Maker, Support
value Tag: String (length 1..20)
aggregate Part { name: String  event Added { name: String } }
aggregate Vendor {
  roles: List<Role>
  tags: List<Tag>
  parts: List<Part>
  event Registered { roles: List<Role>  tags: List<Tag>  parts: List<Part> }
}
command AddPart creates Part { name: String  emits Added { name <- input.name } }
command RegisterVendor creates Vendor {
  roles: List<Role>
  tags: List<Tag>
  parts: List<Part>
  emits Registered { roles <- input.roles  tags <- input.tags  parts <- input.parts }
}
role Buyer { can execute AddPart, RegisterVendor  can read Part, Vendor }
test VendorWithLists {
  given AddPart { name <- "bolt" } by ada -> bolt
  when RegisterVendor { roles <- [Maker, Support] tags <- ["iso27001"] parts <- [bolt] } by ada
  then emits Registered { roles <- [Maker, Support] parts <- [bolt] }
  when RegisterVendor { roles <- [] tags <- [] parts <- [] } by ada
  then ok
}`;

describe('list values in tests', () => {
    it('writes them as arrays of the element type: enum members, value objects, bindings, empty', async () => {
        const r = await loadTexts([{ path: 'shop.tarol', text: model }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const tests = generateNet(r.model).get('Shop')!.tests.get('Shop.Model.Tests.cs')!;
        expect(tests).toContain('new RegisterVendor(new Role[] { Role.Maker, Role.Support }, new Tag[] { new Tag("iso27001") }, new Id<Part>[] { bolt })');
        expect(tests).toContain('Assert.Equal(new Role[] { Role.Maker, Role.Support }, registered2.Roles);');
        expect(tests).toContain('Assert.Equal(new Id<Part>[] { bolt }, registered2.Parts);');
        expect(tests).toContain('new RegisterVendor(new Role[] { }, new Tag[] { }, new Id<Part>[] { })');
    });
});
