using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Headers;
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
using Tarol.Options;
using Tarol.Persistence;
using Tarol.Primitives;
using Tarol.Queries;
using Tarol.Security;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: plans and what stands on them over HTTP, as a model's test has no word for either. The pump stands on the plan of its area or
/// of its station, a dent on its bike, on the drawings of the bike's model.
/// </summary>
public sealed class PlansTests
{
    private const string Ground = "0198a000-0000-7000-8000-000000000001", Yard = "0198a000-0000-7000-8000-000000000002", Other = "0198a000-0000-7000-8000-000000000003";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string Sheet(string id, string name, string picture, string more = "") => $$$"""{"id":"{{{id}}}","name":"{{{name}}}","picture":{"id":"{{{picture}}}"{{{more}}}}}""";

    private static string Plan(string member, params string[] sheets) => $$$"""{"{{{member}}}":{"sheets":[{{{string.Join(',', sheets)}}}]}}""";

    private static string Place(string of, string sheet, string? kind = null, int x = 100, int y = 100)
        => $$$"""{"place":{"of":"{{{of}}}","sheet":"{{{sheet}}}","x":{{{x}}},"y":{{{y}}}{{{(kind is null ? "" : $",\"kind\":\"{kind}\"")}}}}}""";

    [Fact]
    public async Task A_pump_stands_on_the_plan_of_its_area_or_of_its_station()
    {
        await using var town = await Town.Open();
        var (station, area, pump) = await town.Pump();
        var second = await town.Add("/pumps", $$"""{"name":"Pump 2","area":"{{area}}"}""");

        await town.Ok(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Ground, "Station"));
        await town.Ok(HttpMethod.Put, $"/pumps/{second}/place", Place(area, Yard, "Area"));

        Assert.Equal("Pump 1,Pump 2", await town.Names($"/pumps?areaStation={station}", 2));
        Assert.Equal("Pump 1", await town.Names($"/pumps?placeOf={station}", 1));
        Assert.Equal("Pump 2", await town.Names($"/pumps?placeOf={area}&placeSheet={Yard}", 1));
        Assert.Equal("", await town.Names($"/pumps?placeOf={area}&placeSheet={Ground}", 0));
        // the same place again: no event
        var version = await town.Version($"/pumps/{pump}");
        await town.Ok(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Ground, "Station"));
        Assert.Equal(version, await town.Version($"/pumps/{pump}"));
    }

    [Fact]
    public async Task A_place_on_a_plan_of_something_else_is_refused()
    {
        await using var town = await Town.Open();
        var (station, _, pump) = await town.Pump();
        var (elsewhere, _, _) = await town.Pump();

        foreach (var place in new[] { Place(elsewhere, Ground, "Station"), Place(station, Ground, "Area"), Place(station, Ground) })
            Assert.Equal("Place.NotHere", await town.Refused(HttpMethod.Put, $"/pumps/{pump}/place", place, "place"));
        Assert.Equal("Place.SheetGone", await town.Refused(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Other, "Station"), "place"));
        // the picture is 400 by 300: its long side is 10,000
        Assert.Equal("Place.OffSheet", await town.Refused(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Ground, "Station", y: 7501), "place"));
        Assert.Null((await town.Get($"/pumps/{pump}"))["place"]);
    }

    [Fact]
    public async Task A_stored_place_may_stay_after_its_sheet_went_and_only_there()
    {
        await using var town = await Town.Open();
        var (station, _, pump) = await town.Pump();
        await town.Ok(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Ground, "Station"));
        var version = await town.Version($"/pumps/{pump}");

        await town.Ok(HttpMethod.Put, $"/stations/{station}/plan", Plan("plan"));

        await town.Ok(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Ground, "Station"));
        Assert.Equal(version, await town.Version($"/pumps/{pump}"));
        Assert.Equal("Place.SheetGone", await town.Refused(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Ground, "Station", x: 101), "place"));
    }

    [Fact]
    public async Task A_request_without_a_place_takes_nothing_off_and_the_command_for_it_does()
    {
        await using var town = await Town.Open();
        var (station, _, pump) = await town.Pump();
        await town.Ok(HttpMethod.Put, $"/pumps/{pump}/place", Place(station, Ground, "Station"));

        foreach (var nothing in new[] { "{}", """{"place":null}""", """{"plaec":{}}""" })
        {
            using var answer = await town.Send(HttpMethod.Put, $"/pumps/{pump}/place", nothing);
            Assert.Equal(HttpStatusCode.BadRequest, answer.StatusCode);
        }

        Assert.NotNull((await town.Get($"/pumps/{pump}"))["place"]);
        await town.Ok(HttpMethod.Delete, $"/pumps/{pump}/place");
        Assert.Null((await town.Get($"/pumps/{pump}"))["place"]);
        var version = await town.Version($"/pumps/{pump}");
        await town.Ok(HttpMethod.Delete, $"/pumps/{pump}/place");
        Assert.Equal(version, await town.Version($"/pumps/{pump}"));
    }

    [Fact]
    public async Task A_plan_is_stored_as_it_was_checked_and_refused_at_its_sheet()
    {
        await using var town = await Town.Open();
        var (station, area, _) = await town.Pump();
        var sheet = (await town.Get($"/stations/{station}"))["plan"]!["sheets"]![0]!;
        var picture = (string)sheet["picture"]!["id"]!;
        Assert.Equal((400, 300), ((int)sheet["picture"]!["width"]!, (int)sheet["picture"]!["height"]!));
        var version = await town.Version($"/stations/{station}");

        // a size that somebody made up and a blank before the name: what is checked is the stored plan
        await town.Ok(HttpMethod.Put, $"/stations/{station}/plan", Plan("plan", Sheet(Ground, " Ground ", picture, ",\"width\":9,\"height\":9")));
        Assert.Equal(version, await town.Version($"/stations/{station}"));

        // the station's picture on the area's plan
        Assert.Equal("Plan.PictureUnknown", await town.Refused(HttpMethod.Put, $"/areas/{area}/plan", Plan("plan", Sheet(Other, "Roof", picture)), $"plan.{Other}"));
        var many = string.Join(',', Enumerable.Range(0, 13).Select(i => Sheet($"0198a000-0000-7000-8000-0000000001{i:00}", $"Floor {i}", picture)));
        Assert.Equal("Plan.TooManySheets", await town.Refused(HttpMethod.Put, $"/stations/{station}/plan", Plan("plan", many), "plan"));
        // a drawing of another shape can't take the place of this one: everything on it would stand elsewhere
        var wide = await town.Upload($"/stations/{station}/plan", width: 800);
        Assert.Equal("Plan.Proportions", await town.Refused(HttpMethod.Put, $"/stations/{station}/plan", Plan("plan", Sheet(Ground, "Ground", wide)), $"plan.{Ground}"));
        using var none = await town.Send(HttpMethod.Put, $"/stations/{station}/plan", "{}");
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
    }

    [Fact]
    public async Task A_dent_is_on_its_bike_and_not_on_another_of_the_model()
    {
        await using var town = await Town.Open();
        var model = await town.Add("/bike-models", """{"name":"Long John"}""");
        await town.Ok(HttpMethod.Put, $"/bike-models/{model}/drawings", Plan("drawings", Sheet(Ground, "Left", await town.Upload($"/bike-models/{model}/drawings"))));
        var bike = await town.Add("/cargo-bikes", $$"""{"code":"C 1","model":"{{model}}"}""");
        var twin = await town.Add("/cargo-bikes", $$"""{"code":"C 2","model":"{{model}}"}""");
        string Dent(string of) => $$"""{"what":"Dent",{{Place(of, Ground)[1..]}}""";

        await town.Ok(HttpMethod.Post, $"/cargo-bikes/{bike}/note-dent", Dent(bike));
        await town.Ok(HttpMethod.Post, $"/cargo-bikes/{bike}/note-dent", """{"what":"Scratch"}""");
        foreach (var of in new[] { twin, model })
            Assert.Equal("Place.NotHere", await town.Refused(HttpMethod.Post, $"/cargo-bikes/{bike}/note-dent", Dent(of), "place"));

        async Task<JsonArray> Dents() => (await town.Get($"/cargo-bikes/{bike}"))["dents"]!.AsArray();
        var dents = await Dents();
        var (dent, scratch) = ((string)dents[0]!["id"]!, (string)dents[1]!["id"]!);
        await town.Ok(HttpMethod.Put, $"/cargo-bikes/{bike}/dents/{scratch}/place", Place(bike, Ground, x: 50));
        Assert.Equal("Place.NotHere", await town.Refused(HttpMethod.Put, $"/cargo-bikes/{bike}/dents/{scratch}/place", Place(twin, Ground), "place"));
        await town.Ok(HttpMethod.Delete, $"/cargo-bikes/{bike}/dents/{dent}/place");
        dents = await Dents();
        Assert.Null(dents[0]!["place"]);
        Assert.Equal(50, (int)dents[1]!["place"]!["x"]!);

        // the drawing goes: the place that is stored stays, and no other is taken on it
        await town.Ok(HttpMethod.Put, $"/bike-models/{model}/drawings", Plan("drawings"));
        await town.Ok(HttpMethod.Put, $"/cargo-bikes/{bike}/dents/{scratch}/place", Place(bike, Ground, x: 50));
        Assert.Equal("Place.SheetGone", await town.Refused(HttpMethod.Put, $"/cargo-bikes/{bike}/dents/{scratch}/place", Place(bike, Ground, x: 51), "place"));

        await town.Ok(HttpMethod.Post, $"/cargo-bikes/{bike}/mend-dent", $$"""{"dent":"{{dent}}"}""");
        using var gone = await town.Send(HttpMethod.Put, $"/cargo-bikes/{bike}/dents/{dent}/place", Place(bike, Ground));
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
    }

    [Fact]
    public async Task A_plans_pictures_stay_and_who_may_only_read_it_sends_none()
    {
        await using var town = await Town.Open();
        var (station, _, _) = await town.Pump();
        var kept = (string)(await town.Get($"/stations/{station}"))["plan"]!["sheets"]![0]!["picture"]!["id"]!;
        var left = await town.Upload($"/stations/{station}/plan");

        using (var sent = await town.Picture($"/stations/{station}/plan", "mechanic"))
            Assert.Equal(HttpStatusCode.Forbidden, sent.StatusCode);
        Assert.Equal(HttpStatusCode.OK, await town.See($"/stations/{station}/plan", kept, "mechanic"));
        Assert.Equal(HttpStatusCode.Forbidden, await town.See($"/stations/{station}/plan", kept, "rider"));

        town.Clock.Ahead = TimeSpan.FromDays(8);
        for (var tries = 0; await town.See($"/stations/{station}/plan", left) == HttpStatusCode.OK; tries++)
        {
            Assert.True(tries < 500);
            await Task.Delay(50, Ct);
        }

        Assert.Equal(HttpStatusCode.OK, await town.See($"/stations/{station}/plan", kept));
    }

    [Fact]
    public async Task A_host_that_keeps_no_pictures_saves_no_plan()
    {
        await using var town = await Town.Open(keeps: false);
        var station = await town.Add("/stations", """{"name":"North"}""");

        using var answer = await town.Send(HttpMethod.Put, $"/stations/{station}/plan", Plan("plan", Sheet(Ground, "Ground", await town.Upload($"/stations/{station}/plan"))));

        Assert.Equal(HttpStatusCode.InternalServerError, answer.StatusCode);
        Assert.Null((await town.Get($"/stations/{station}"))["plan"]);
    }

    /// <summary>An entry whose kind is known at run time only: one record for all, with a plan or a place in it.</summary>
    private static string Entries(params string[] entries) => $$"""{"entries":[{{string.Join(',', entries)}}]}""";

    private static string Drawn(string picture, string more = "") => $$"""{"key":"yard",{{Plan("drawing", Sheet(Ground, "Ground", picture, more))[1..]}}""";

    private static string Spot(string of, string sheet = Ground) => $$$"""{"key":"meter","spot":{"of":"{{{of}}}","sheet":"{{{sheet}}}","x":100,"y":100}}""";

    [Fact]
    public async Task A_plan_and_a_place_in_a_record_are_checked_by_the_applications_code()
    {
        await using var town = await Town.Open();
        var (sheet, twin) = (await town.FactSheet(), await town.FactSheet());
        var path = $"/fact-sheets/{sheet}/entries";
        var picture = await town.Upload(path);

        // a size that somebody made up: what is stored is the checked plan
        await town.Ok(HttpMethod.Put, path, Entries("""{"key":"hint","note":"Back yard"}""", Drawn(picture, ",\"width\":9,\"height\":9"), Spot(sheet)));

        var entries = (await town.Get($"/fact-sheets/{sheet}"))["entries"]!.AsArray();
        Assert.Equal("Back yard", (string)entries[0]!["note"]!);
        Assert.Null(entries[0]!["drawing"]);
        Assert.Equal((400, 300), ((int)entries[1]!["drawing"]!["sheets"]![0]!["picture"]!["width"]!, (int)entries[1]!["drawing"]!["sheets"]![0]!["picture"]!["height"]!));
        Assert.Equal((sheet, Ground, 100), ((string)entries[2]!["spot"]!["of"]!, (string)entries[2]!["spot"]!["sheet"]!, (int)entries[2]!["spot"]!["x"]!));

        // the same again changes nothing: the records are compared with their plans and places
        var version = await town.Version($"/fact-sheets/{sheet}");
        await town.Ok(HttpMethod.Put, path, Entries("""{"key":"hint","note":"Back yard"}""", Drawn(picture), Spot(sheet)));
        Assert.Equal(version, await town.Version($"/fact-sheets/{sheet}"));

        Assert.Equal("Plan.PictureUnknown", await town.Refused(HttpMethod.Put, $"/fact-sheets/{twin}/entries", Entries(Drawn(picture)), $"entries[0].drawing.{Ground}"));
        Assert.Equal("Place.NotHere", await town.Refused(HttpMethod.Put, path, Entries(Drawn(picture), Spot(twin)), "entries[1].spot"));
        Assert.Equal("Place.SheetGone", await town.Refused(HttpMethod.Put, path, Entries(Drawn(picture), Spot(sheet, Other)), "entries[1].spot"));
    }

    [Fact]
    public async Task The_application_says_which_events_keep_the_pictures_of_a_plan_in_a_record()
    {
        await using var town = await Town.Open();
        var sheet = await town.FactSheet();
        var path = $"/fact-sheets/{sheet}/entries";
        var (kept, left) = (await town.Upload(path), await town.Upload(path));
        await town.Ok(HttpMethod.Put, path, Entries(Drawn(kept)));

        town.Clock.Ahead = TimeSpan.FromDays(8);
        for (var tries = 0; await town.See(path, left) == HttpStatusCode.OK; tries++)
        {
            Assert.True(tries < 500);
            await Task.Delay(50, Ct);
        }

        Assert.Equal(HttpStatusCode.OK, await town.See(path, kept));
    }

    /// <summary>What a fact sheet stored before its entries had a drawing and a spot: the lock doesn't see a record's members, so this reads it.</summary>
    [Fact]
    public void An_entry_that_was_stored_without_a_plan_and_a_place_has_none()
    {
        var codec = new EventCodec(ValueObjectJson.Options(RentalsJson.Default)).Add<FactSheet>();

        var noted = Assert.IsType<FactSheet.Noted>(codec.Decode(FactSheet.StreamType, new EventType("fact_sheet.noted", 1), """{"entries":[{"key":"hint","note":"Back yard"}]}"""u8));

        var entry = Assert.Single(noted.Entries);
        Assert.Equal("Back yard", entry.Note.ToNullable());
        Assert.True(entry.Drawing.IsNone && entry.Spot.IsNone);
    }

    private sealed class MovableClock : TimeProvider
    {
        public TimeSpan Ahead { get; set; }

        public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + Ahead;
    }

    /// <summary>The rentals over HTTP, for the people of the stations.</summary>
    private sealed class Town : IAsyncDisposable
    {
        private readonly WebApplication _app;
        private readonly HttpClient _client;

        private Town(WebApplication app, MovableClock clock) => (_app, _client, Clock) = (app, new HttpClient { BaseAddress = new Uri(app.Urls.First()) }, clock);

        public MovableClock Clock { get; }

        public static async Task<Town> Open(bool keeps = true)
        {
            var clock = new MovableClock();
            var tenant = Id<ITenant>.New();
            var builder = WebApplication.CreateSlimBuilder();
            builder.Logging.ClearProviders();
            builder.Services.AddSingleton<TimeProvider>(clock);
            builder.Services.AddSingleton<IKeyStore>(_ => new InMemoryKeyStore(new ConfiguredKeyEncryptionKey("test", RandomNumberGenerator.GetBytes(32)), TimeProvider.System));
            builder.Services.AddTarol(GeneratedModule.Module.With(new SecurityModule(RentalsSecurity.Map)))
                .UseInMemoryStore().UseInMemoryReadModels().AddSecurity(_ => { }).AddEndpoints().AddFiles().UseInMemoryBlobStore()
                .AddScopedFiles(o => o.Interval = TimeSpan.FromMilliseconds(100))
                .AddProjections(p => p.AddModules());
            builder.Services.AddRentalsRules();
            if (keeps)
                builder.Services.AddRentalsFiles().AddFactSheetFiles();
            else
                builder.Services.KeepFiles<Station, Station.Opened>(static (_, _) => []);   // some module keeps files: the host starts
            builder.Services.AddAuthentication();
            builder.Services.AddAuthorization();
            var app = builder.Build();
            app.Urls.Add("http://127.0.0.1:0");
            app.Use((http, next) =>
            {
                var role = http.Request.Headers["X-Role"].ToString();
                http.User = new ClaimsPrincipal(new ClaimsIdentity([new("sub", role), new("tenant", tenant.Value.ToString()), new("role", role)], "test", "sub", "role"));
                return next(http);
            });
            app.UseAuthorization();
            app.MapModules();
            app.MapPlanPictures();
            await app.StartAsync(Ct);
            return new Town(app, clock);
        }

        /// <summary>A station with a plan, an area of it with its own, and a pump in the area.</summary>
        public async Task<(string Station, string Area, string Pump)> Pump()
        {
            var station = await Add("/stations", """{"name":"North"}""");
            await Ok(HttpMethod.Put, $"/stations/{station}/plan", Plan("plan", Sheet(Ground, "Ground", await Upload($"/stations/{station}/plan"))));
            var area = await Add("/areas", $$"""{"name":"Yard","station":"{{station}}"}""");
            await Ok(HttpMethod.Put, $"/areas/{area}/plan", Plan("plan", Sheet(Yard, "Yard", await Upload($"/areas/{area}/plan"))));
            return (station, area, await Add("/pumps", $$"""{"name":"Pump 1","area":"{{area}}"}"""));
        }

        /// <summary>The fact sheet of a new station, with nothing in it.</summary>
        public async Task<string> FactSheet() => await Add("/fact-sheets", $$"""{"station":"{{await Add("/stations", """{"name":"North"}""")}}"}""");

        private async Task<HttpResponseMessage> Send(HttpMethod method, string path, HttpContent? content, string role)
        {
            using var request = new HttpRequestMessage(method, path) { Content = content };
            request.Headers.Add("X-Role", role);
            if (method == HttpMethod.Post)
                request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            return await _client.SendAsync(request, Ct);
        }

        public Task<HttpResponseMessage> Send(HttpMethod method, string path, string? json) => Send(method, path, json is null ? null : new StringContent(json, Encoding.UTF8, "application/json"), "staff");

        public async Task Ok(HttpMethod method, string path, string? json = null)
        {
            using var answer = await Send(method, path, json);
            Assert.True(answer.IsSuccessStatusCode, $"{path} {answer.StatusCode} {await answer.Content.ReadAsStringAsync(Ct)}");
        }

        /// <summary>The code of the refusal at a member of the request.</summary>
        public async Task<string> Refused(HttpMethod method, string path, string json, string member)
        {
            using var answer = await Send(method, path, json);
            var body = await answer.Content.ReadAsStringAsync(Ct);
            Assert.True(answer.StatusCode == HttpStatusCode.BadRequest, $"{path} {answer.StatusCode} {body}");
            return (string)JsonNode.Parse(body)!["errors"]![member]![0]!;
        }

        public async Task<string> Add(string path, string json)
        {
            using var answer = await Send(HttpMethod.Post, path, json);
            var body = await answer.Content.ReadAsStringAsync(Ct);
            Assert.True(answer.IsSuccessStatusCode, $"{path} {answer.StatusCode} {body}");
            return (string)JsonNode.Parse(body)!["id"]!;
        }

        public async Task<JsonNode> Get(string path)
        {
            using var answer = await Send(HttpMethod.Get, path, null, "staff");
            return JsonNode.Parse(await answer.Content.ReadAsStringAsync(Ct))!;
        }

        public async Task<string> Version(string path)
        {
            using var answer = await Send(HttpMethod.Get, path, null, "staff");
            return answer.Headers.ETag!.Tag;
        }

        /// <summary>The names in a list, once it has as many rows as are expected.</summary>
        public async Task<string> Names(string path, int count)
        {
            for (var tries = 0; ; tries++)
            {
                var items = (await Get(path))["items"]!.AsArray();
                if (items.Count == count || tries > 100)
                    return string.Join(',', items.Select(x => (string)x!["name"]!));
                await Task.Delay(50, Ct);
            }
        }

        /// <summary>Sends the frame and the scan of a JPEG, 300 high.</summary>
        public Task<HttpResponseMessage> Picture(string plan, string role = "staff", int width = 400)
        {
            var jpeg = Convert.FromHexString("FFD8FFC0000B080000000001011100FFDA0008010100003F00D2FFD9");
            BinaryPrimitives.WriteUInt16BigEndian(jpeg.AsSpan(7), 300);
            BinaryPrimitives.WriteUInt16BigEndian(jpeg.AsSpan(9), (ushort)width);
            return Send(HttpMethod.Post, $"{plan}/pictures", new ByteArrayContent(jpeg) { Headers = { ContentType = new MediaTypeHeaderValue("image/jpeg") } }, role);
        }

        public async Task<string> Upload(string plan, int width = 400)
        {
            using var answer = await Picture(plan, width: width);
            var body = await answer.Content.ReadAsStringAsync(Ct);
            Assert.True(answer.IsSuccessStatusCode, $"{plan} {answer.StatusCode} {body}");
            return (string)JsonNode.Parse(body)!["file"]!["id"]!;
        }

        public async Task<HttpStatusCode> See(string plan, string picture, string role = "staff")
        {
            using var answer = await Send(HttpMethod.Get, $"{plan}/pictures/{picture}", null, role);
            return answer.StatusCode;
        }

        public async ValueTask DisposeAsync()
        {
            _client.Dispose();
            await _app.DisposeAsync();
        }
    }
}
