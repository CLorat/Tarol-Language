using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using Rentals;
using Tarol.Changes;
using Tarol.Changes.AspNetCore;
using Tarol.Messaging;
using Tarol.Sagas;
using Tarol.Queries;
using Tarol.Security;

var builder = WebApplication.CreateSlimBuilder(args);
// one module per context (D-46): each context is a project of its own
var tarol = builder.Services.AddTarol(
        Rentals.GeneratedModule.Module.With(new SecurityModule(RentalsSecurity.Map)),
        Rentals.Workshop.GeneratedModule.Module.With(new SecurityModule(Rentals.Workshop.WorkshopSecurity.Map)))
    .UseInMemoryStore()
    .UseInMemoryReadModels()
    .AddReactionWorker()
    // the contexts' contract events: published from the outbox, consumed through the inbox; in one process in memory
    .AddMessaging("rentals", m => m
        .Publish(Rentals.GeneratedPublications.Set)
        .Publish(Rentals.Workshop.GeneratedPublications.Set)
        .Consume(Rentals.GeneratedConsumers.Set)
        .Consume(Rentals.Workshop.GeneratedConsumers.Set)
        .Trust("rentals", t => t.AnyTenant())
        .Trust("workshop", t => t.AnyTenant())
        .UseInMemoryTransport()
        .UseInMemoryDeadLetters())
    .AddSecurity(roles => { })
    .AddEndpoints()
    .AddFindings(f => f.Add(RentalsFindings.Rules));
// the lists of the model, projected in this process (one host for writes and reads)
tarol.AddProjections(p => p.AddModules());
builder.Services.AddRentalsRules();
// the contexts' answers to the contract queries other contexts ask (D-47): Rentals' rental shows Workshop's bike checks
Rentals.Workshop.WorkshopContracts.AddWorkshopContracts(builder.Services);
// Development only: a sign-in for the browser's end-to-end tests (Tarol-Svelte apps/screens), never in production.
if (builder.Environment.IsDevelopment())
    builder.Services.AddAuthentication(DevSignIn.Name).AddScheme<AuthenticationSchemeOptions, DevSignIn>(DevSignIn.Name, null);
else
    builder.Services.AddAuthentication();
builder.Services.AddAuthorization();
builder.Services.AddOpenApi(o => tarol.Modules.ConfigureOpenApi(o));

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();
app.MapOpenApi();
app.MapModules();
app.MapTarolFindings();

if (args is ["openapi", var file])
{
    app.Urls.Add("http://127.0.0.1:0");
    await app.StartAsync();
    using var http = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };
    // the listening port is random: without the servers entry the document is the same on every run
    var document = System.Text.Json.Nodes.JsonNode.Parse(await http.GetStringAsync("/openapi/v1.json"))!.AsObject();
    document.Remove("servers");
    await File.WriteAllTextAsync(file, document.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }) + "\n");
    await app.StopAsync();
    return;
}

app.Run();

/// <summary>
/// The development sign-in: <c>Authorization: Bearer dev:&lt;user&gt;:&lt;role&gt;[,&lt;role&gt;]</c> is that user with those roles
/// in one fixed tenant. Registered in the Development environment only.
/// </summary>
sealed class DevSignIn(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string Name = "Dev";
    static readonly string Tenant = "0193f5a0-0000-7000-8000-000000000001";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header = Request.Headers.Authorization.ToString();
        if (!header.StartsWith("Bearer dev:", StringComparison.Ordinal)) return Task.FromResult(AuthenticateResult.NoResult());
        var parts = header["Bearer dev:".Length..].Split(':');
        if (parts is not [var user, var roles] || user.Length == 0) return Task.FromResult(AuthenticateResult.Fail("dev:<user>:<roles>"));
        var claims = new List<Claim> { new("sub", user), new("tenant", Tenant) };
        claims.AddRange(roles.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(r => new Claim("role", r)));
        var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, Name, "sub", "role"));
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Name)));
    }
}
