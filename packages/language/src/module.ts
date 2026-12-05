import {
    AstUtils, createDefaultCoreModule, createDefaultSharedCoreModule, DefaultScopeProvider, EMPTY_SCOPE, inject, MapScope,
    type AstNode, type AstNodeDescription, type DefaultSharedCoreModuleContext, type LangiumCoreServices,
    type LangiumSharedCoreServices, type Module, type PartialLangiumCoreServices, type ReferenceInfo, type Scope
} from 'langium';
import { TarolGeneratedModule, TarolGeneratedSharedModule } from './language/generated/module.js';
import * as ast from './language/generated/ast.js';

/**
 * Names in Tarol: every declaration is visible by its own name inside its context and as `<Context>.<Name>` from
 * everywhere. A declaration inside an aggregate (an error, an entity) is also visible as `<Aggregate>.<Name>` and
 * `<Context>.<Aggregate>.<Name>`. A plain name resolves in the referring file's context first. When two aggregates of the
 * context declare the same name (an error `SystemRetired` in two of them), the plain name is the one of the referring
 * aggregate (the aggregate it is written in, or its command's); from anywhere else it is ambiguous and doesn't resolve:
 * write `<Aggregate>.<Name>`.
 */
export class TarolScopeProvider extends DefaultScopeProvider {
    override getScope(context: ReferenceInfo): Scope {
        const referenceType = this.reflection.getReferenceType(context);
        const file = AstUtils.getContainerOfType(context.container, ast.isFile);
        const own = file?.context;
        const descriptions = new Map<string, AstNodeDescription>();
        const add = (name: string, node: AstNode) => {
            if (!descriptions.has(name)) descriptions.set(name, this.descriptions.createDescription(node, name));
        };
        // the aggregate the reference is written in, or the one its command acts on
        const home = AstUtils.getContainerOfType(context.container, ast.isAggregateDecl)?.name
            ?? AstUtils.getContainerOfType(context.container, ast.isCommandDecl)?.aggregate.$refText.split('.').at(-1);
        // plain names of declarations inside an aggregate of the own context, decided after the walk
        const members = new Map<string, { aggregate: string, node: AstNode }[]>();
        const files: ast.File[] = this.services.shared.workspace.LangiumDocuments.all
            .map(d => d.parseResult.value).filter(ast.isFile).toArray();
        if (file && !files.includes(file)) files.push(file);
        // own context first, so a plain name finds the nearest declaration
        files.sort((a, b) => Number(b.context === own) - Number(a.context === own));
        for (const f of files) {
            for (const node of AstUtils.streamAllContents(f)) {
                if (!this.reflection.isSubtype(node.$type, referenceType)) continue;
                const name = (node as { name?: string }).name;
                if (!name) continue;
                const aggregate = AstUtils.getContainerOfType(node.$container, ast.isAggregateDecl);
                if (aggregate) {
                    if (f.context === own) add(`${aggregate.name}.${name}`, node);
                    add(`${f.context}.${aggregate.name}.${name}`, node);
                    if (f.context === own) members.set(name, [...(members.get(name) ?? []), { aggregate: aggregate.name, node }]);
                } else {
                    if (f.context === own) add(name, node);
                    add(`${f.context}.${name}`, node);
                }
            }
        }
        for (const [name, candidates] of members) {
            const mine = candidates.find(c => c.aggregate === home);
            if (mine) descriptions.set(name, this.descriptions.createDescription(mine.node, name));
            else if (candidates.length === 1) add(name, candidates[0]!.node);
        }
        return descriptions.size === 0 ? EMPTY_SCOPE : new MapScope([...descriptions.values()]);
    }

    constructor(private readonly services: LangiumCoreServices) {
        super(services);
    }
}

export const TarolModule: Module<LangiumCoreServices, PartialLangiumCoreServices> = {
    references: {
        ScopeProvider: services => new TarolScopeProvider(services)
    }
};

export function createTarolServices(context: DefaultSharedCoreModuleContext): {
    shared: LangiumSharedCoreServices,
    Tarol: LangiumCoreServices
} {
    const shared = inject(createDefaultSharedCoreModule(context), TarolGeneratedSharedModule);
    const Tarol = inject(createDefaultCoreModule({ shared }), TarolGeneratedModule, TarolModule);
    shared.ServiceRegistry.register(Tarol);
    return { shared, Tarol };
}
