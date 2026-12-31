using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Tarol.Changes;
using Tarol.Changes.AspNetCore;
using Tarol.Files;
using Tarol.Kernel;
using Tarol.Persistence;
using Tarol.Queries;
using Tarol.Security;
using Tarol.StronglyTypedId;

namespace Rentals.Tests;

/// <summary>Hand-written: `search name, key` of a list (D-94) over HTTP, as the box above the list asks it.</summary>
public sealed class ListSearchTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_duties_are_found_by_a_part_of_their_name_or_key()
    {
        var tenant = Id<ITenant>.New();
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        // the rentals' photos: MapModules asks for a key store
        builder.Services.AddSingleton<IKeyStore>(_ => new InMemoryKeyStore(new ConfiguredKeyEncryptionKey("test", RandomNumberGenerator.GetBytes(32)), TimeProvider.System));
        builder.Services.AddTarol(GeneratedModule.Module.With(new SecurityModule(RentalsSecurity.Map)))
            .UseInMemoryStore().UseInMemoryReadModels().AddSecurity(_ => { }).AddEndpoints().AddFiles().UseInMemoryBlobStore()
            .AddProjections(p => p.AddModules());
        builder.Services.AddRentalsRules();
        builder.Services.AddAuthentication();
        builder.Services.AddAuthorization();
        await using var app = builder.Build();
        app.Urls.Add("http://127.0.0.1:0");
        app.Use((http, next) =>
        {
            http.User = new ClaimsPrincipal(new ClaimsIdentity([new("sub", "sam"), new("tenant", tenant.Value.ToString()), new("role", "staff")], "test", "sub", "role"));
            return next(http);
        });
        app.UseAuthorization();
        app.MapModules();
        await app.StartAsync(Ct);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };
        foreach (var (key, name) in new[] { ("first-aid", "Erste Hilfe"), ("night-watch", "Nachtwache"), ("tidy", "Übergabe") })
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "/duties") { Content = new StringContent($$"""{"key":"{{key}}","name":"{{name}}","badge":"X","sign":"X","shift":"Day"}""", Encoding.UTF8, "application/json") };
            request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            using var answer = await client.SendAsync(request, Ct);
            Assert.True(answer.IsSuccessStatusCode, await answer.Content.ReadAsStringAsync(Ct));
        }
        async Task<string[]> Find(string query)
            => [.. JsonNode.Parse(await client.GetStringAsync($"/duties?{query}", Ct))!["items"]!.AsArray().Select(r => (string)r!["name"]!)];
        // 503 until the list is built, then the rows follow the events
        for (var tries = 0; (await client.GetAsync("/duties", Ct)).StatusCode != HttpStatusCode.OK || (await Find("")).Length < 3; tries++)
        {
            Assert.True(tries < 500);
            await Task.Delay(20, Ct);
        }

        Assert.Equal(["Nachtwache"], await Find("q=WACHE"));                  // by its name, whatever the case
        Assert.Equal(["Erste Hilfe"], await Find("q=t-aid"));                 // by its key
        Assert.Equal(["Übergabe"], await Find("q=%C3%BCber&shift=Day"));     // beside a filter
        Assert.Empty(await Find("q=%25"));                                   // no wildcard
        Assert.Equal(3, (await Find("q=")).Length);
        using var refused = await client.GetAsync($"/duties?q={new string('x', 101)}", Ct);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
    }
}
