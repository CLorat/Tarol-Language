using Rentals;
using Tarol.Changes;
using Tarol.Changes.AspNetCore;
using Tarol.Queries;
using Tarol.Security;

var builder = WebApplication.CreateSlimBuilder(args);
var tarol = builder.Services.AddTarol(Rentals.GeneratedModule.Module.With(new SecurityModule(RentalsSecurity.Map)))
    .UseInMemoryStore()
    .AddSecurity(roles => { })
    .AddEndpoints()
    .AddFindings(f => f.Add(RentalsFindings.Rules));
builder.Services.AddRentalsRules();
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
