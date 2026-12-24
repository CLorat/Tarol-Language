# Operations: entries that change nothing

An `operation` is an HTTP entry that neither changes an aggregate nor reads stored data: it asks another system (an AI, a price
service), makes a document, tries something out. It is one action, not a service: a service stays C# that the operation's
code uses.

```tarol
context Papers {
  routePrefix "/api"
}

value Wish: Text (length 1..4000)
value Body: Text (length 1..100000)
/// Written in C#: only its name is known here.
extern record Parsed
record Proposal { body: Body  attempts: Int }
error AiUnavailable unavailable en "The AI service does not answer."

aggregate Paper {
  body: Body
  states Draft initial
  event Written { body: Body -> Draft }
}
command WritePaper creates Paper { body: Body  emits Written from input }

/// Has the AI write a proposal, or change the text it is given.
operation ProposePaper implemented in code {
  wish: Wish
  body: Body?
  returns Proposal
  raises AiUnavailable
}
operation PreviewPaper implemented in code {
  route POST "/api/paper-preview"
  body: Body
  returns Parsed
}
operation PrintPaper implemented in code {
  route GET "/api/papers/{paper}/pdf"
  paper: Paper
  notes: Bool = false
  reads Paper at input.paper
  returns File "application/pdf"
}

role Editor { can execute WritePaper, ProposePaper, PreviewPaper, PrintPaper  can read Paper }
```

## Members

| Member | What it says |
|---|---|
| `route VERB "/…"` | default `POST /<operation-in-kebab-case>` below the `routePrefix`; no two entries share a route |
| fields | the input, checked as a command's is. `= value` is the default of a `Bool`, number, text or enum. On `GET` the fields outside the route are the query string: single values only |
| `reads X at input.x` | loaded before your code; 404 when missing, 403 unless the role `can read X` (with its `where`) |
| `returns T` | a record, `extern record`, value or list as JSON; `File "<content type>"` a download; without it 204 |
| `raises E, F` | the errors your code may answer with: the client's typed codes. An error of kind `unavailable` is a 503 |

A role grants it with `can execute`, without `where`. `emits`, `transitions` and `guard` belong to a command.

## Your code

The generator writes the input and half of a class; the build fails until you write the other half, in the context's project:

```csharp
public sealed partial class ProposePaperOperation(PaperAi? ai)          // services; T? may be missing
{
    public async partial Task<Result<Proposal>> Run(ProposePaper input, ChangeContext context, CancellationToken cancellationToken)
        => ai is not null && await ai.Write(input.Wish.Value, cancellationToken) is { } proposal
            ? proposal : Error.Unavailable(PapersErrors.AiUnavailable);
}
```

`context.Read<Paper>()` is what `reads` loaded; a file is `new FileAnswer(bytes, "paper.pdf")`. A service of the host is an
interface in the context's project. Details: Tarol-Net's skill `tarol-operation-endpoints`. The browser calls
`api.operations.proposePaper(…)`; no form or screen is generated.

## Mistakes

- **It changes nothing by itself.** To store its result, let the client send a command, or run one from `Run` (`ChangePipeline`).
- **A repeated request runs again** (an AI call costs money): what must happen once is a command.
- Throwing when a service is down: answer the `unavailable` error.
- Reading a list or a record of the context through an operation: that is a `list` or a `view`.
