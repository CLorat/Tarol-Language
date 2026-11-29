using Rentals;
using Tarol.Changes;
using Tarol.Changes.AspNetCore;
using Tarol.Queries;
using Tarol.Security;

var builder = WebApplication.CreateSlimBuilder(args);
var tarol = builder.Services.AddTarol(Rentals.GeneratedModule.Module.With(new SecurityModule(RentalsSecurity.Map)))
    .UseInMemoryStore()
    .AddSecurity(roles => { })
    .AddEndpoints();
builder.Services.AddRentalsRules();
builder.Services.AddAuthentication();
builder.Services.AddAuthorization();
builder.Services.AddOpenApi(o => tarol.Modules.ConfigureOpenApi(o));

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();
app.MapOpenApi();
app.MapModules();

if (args is ["openapi", var file])
{
    app.Urls.Add("http://127.0.0.1:0");
    await app.StartAsync();
    using var http = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };
    await File.WriteAllTextAsync(file, await http.GetStringAsync("/openapi/v1.json"));
    await app.StopAsync();
    return;
}

app.Run();
