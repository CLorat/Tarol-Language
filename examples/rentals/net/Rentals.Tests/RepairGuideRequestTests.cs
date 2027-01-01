using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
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
using Tarol.RichText;
using Tarol.Security;
using Tarol.StronglyTypedId;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: a repair guide's text over HTTP (D-97). The request may be as long as the longest text, in every script and however its JSON is
/// escaped, while every other command keeps its 64 KiB. A picture stays once an event names it, which the generated AddRentalsFiles says.
/// </summary>
public sealed class RepairGuideRequestTests
{
    // one pixel's frame and scan of a JPEG
    private static readonly byte[] Jpeg = [0xFF, 0xD8, .. Convert.FromHexString("FFC0000B080001000101011100FFDA0008010100003F00D2FFD9")];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A letter of every width that UTF-8 has, one and two UTF-16 units, and the two that JSON always escapes.</summary>
    public static TheoryData<string, string> Scripts => new()
    {
        { "Latin", "a" }, { "German", "ß" }, { "Greek", "λ" }, { "Cyrillic", "ж" }, { "Hebrew", "ש" }, { "Arabic", "ع" }, { "Devanagari", "क" }, { "Thai", "ก" },
        { "Chinese", "修" }, { "Japanese", "あ" }, { "Korean", "한" }, { "Emoji", "🔧" }, { "rare Chinese", "𠮷" }, { "quotes", "\"" }, { "backslashes", "\\" }
    };

    /// <summary>What a client sends that writes every letter beyond ASCII as \uXXXX, as Python's json does.</summary>
    private static string Escaped(string json) => string.Concat(json.Select(c => c < 0x80 ? c.ToString() : $"\\u{(int)c:x4}"));

    private static TextPart Paragraph(IEnumerable<TextRun> runs) => new() { Kind = TextPartKinds.Paragraph, Runs = [.. runs] };

    private static int Size(FormattedText text) => Encoding.UTF8.GetByteCount(text.ToJson());

    /// <summary>A text of TextLimits.MaxBytes, all of it this letter.</summary>
    private static FormattedText Longest(string letter)
    {
        FormattedText Of(int letters) => FormattedText.Create([Paragraph([new TextRun { Text = string.Concat(Enumerable.Repeat(letter, letters)) }])]);
        var one = Size(Of(2)) - Size(Of(1));
        var text = Of((TextLimits.MaxBytes - Size(Of(1))) / one + 1);
        Assert.InRange(Size(text), TextLimits.MaxBytes - one, TextLimits.MaxBytes);
        return text;
    }

    /// <summary>A text the guide allows, its 5,000 letters each with another look than the one before it.</summary>
    private static FormattedText Colourful(string letter)
    {
        var runs = Enumerable.Range(0, 5000 / letter.Length).Select(i => new TextRun { Text = letter, Bold = i % 2 == 0, Italic = i % 3 == 0 });
        return FormattedText.Create(runs.Chunk(50).Select(Paragraph));
    }

    private static string Body(FormattedText text, string startedFrom) => $$"""{"text":{{text.ToJson()}},"startedFrom":"{{startedFrom}}"}""";

    [Theory]
    [MemberData(nameof(Scripts))]
    public void The_longest_text_of_every_script_fits_the_request(string script, string letter)
    {
        var limit = typeof(WriteRepairGuide).GetCustomAttribute<EndpointAttribute>()!.MaxBody;
        var text = Longest(letter);

        Assert.True(Encoding.UTF8.GetByteCount(Body(text, text.Mark())) + 64 * 1024 <= limit, script);
        Assert.True(Encoding.UTF8.GetByteCount(Escaped(Body(text, text.Mark()))) + 64 * 1024 <= limit, $"{script}, escaped");
    }

    [Fact]
    public async Task The_longest_text_of_a_guide_is_saved_and_another_command_keeps_its_limit()
    {
        await using var workshop = await Workshop.Open();
        var guide = await workshop.Add("Change a tube");
        var mark = FormattedText.Empty.Mark();
        // the rule's 5,000 letters say nothing about the size: with their looks they are more than the 64 KiB of a command
        foreach (var letter in new[] { "修", "ж", "🔧" })
        {
            var text = Colourful(letter);
            Assert.InRange(Size(text), 64 * 1024, TextLimits.MaxBytes);
            await workshop.Saved(guide, Escaped(Body(text, mark)));
            mark = text.Mark();
        }

        // through the limit of the request, and refused by the text's own rule: a person reads why
        using (var tooLong = await workshop.Write(guide, Escaped(Body(Longest("ж"), mark))))
        {
            Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
            Assert.Contains(TextErrors.TooLongCode, await tooLong.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        }

        using (var tooLarge = await workshop.Write(guide, Body(FormattedText.Empty, new string('x', 3 * TextLimits.MaxBytes + 64 * 1024))))
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, tooLarge.StatusCode);
        using var title = await workshop.Post("/repair-guides", $$"""{"title":"{{new string('x', 64 * 1024)}}"}""");
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, title.StatusCode);
    }

    [Fact]
    public async Task A_picture_of_a_saved_text_stays_and_one_that_was_only_uploaded_goes()
    {
        await using var workshop = await Workshop.Open();
        var guide = await workshop.Add("Change a tube");
        var (kept, left) = (await workshop.Upload(guide, "mo"), await workshop.Upload(guide, "mo"));
        var text = Showing(kept);

        Assert.Equal(HttpStatusCode.NotFound, await workshop.See(guide, kept, "max"));          // his alone until the text is saved
        using (var stolen = await workshop.Write(guide, Body(Showing(left), FormattedText.Empty.Mark()), "max"))
        {
            Assert.Equal(HttpStatusCode.Conflict, stolen.StatusCode);
            Assert.Contains("File.NotUsable", await stolen.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        }

        await workshop.Saved(guide, Body(text, FormattedText.Empty.Mark()));
        Assert.Equal(HttpStatusCode.OK, await workshop.See(guide, kept, "max"));
        Assert.Equal(HttpStatusCode.NotFound, await workshop.See(await workshop.Add("Another"), kept, "mo"));

        workshop.Clock.Ahead = TimeSpan.FromDays(8);
        for (var tries = 0; await workshop.See(guide, left, "mo") == HttpStatusCode.OK; tries++)
        {
            Assert.True(tries < 500);
            await Task.Delay(50, Ct);
        }

        Assert.Equal(HttpStatusCode.OK, await workshop.See(guide, kept, "max"));
        await workshop.Saved(guide, Body(FormattedText.Empty, text.Mark()));
        Assert.Equal(HttpStatusCode.OK, await workshop.See(guide, kept, "max"));                // an older version of the text still shows it
    }

    private static FormattedText Showing(string picture) => FormattedText.Create([new TextPart { Kind = TextPartKinds.Image, Image = picture, Alt = "The valve" }]);

    private sealed class MovableClock : TimeProvider
    {
        public TimeSpan Ahead { get; set; }

        public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + Ahead;
    }

    /// <summary>The rentals over HTTP, for two mechanics.</summary>
    private sealed class Workshop : IAsyncDisposable
    {
        private readonly WebApplication _app;
        private readonly HttpClient _client;

        private Workshop(WebApplication app, MovableClock clock) => (_app, _client, Clock) = (app, new HttpClient { BaseAddress = new Uri(app.Urls.First()) }, clock);

        public MovableClock Clock { get; }

        public static async Task<Workshop> Open()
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
            builder.Services.AddRentalsFiles();
            builder.Services.AddAuthentication();
            builder.Services.AddAuthorization();
            var app = builder.Build();
            app.Urls.Add("http://127.0.0.1:0");
            app.Use((http, next) =>
            {
                http.User = new ClaimsPrincipal(new ClaimsIdentity([new("sub", http.Request.Headers["X-User"].ToString()), new("tenant", tenant.Value.ToString()), new("role", "mechanic")], "test", "sub", "role"));
                return next(http);
            });
            app.UseAuthorization();
            app.MapModules();
            app.MapRepairGuidePictures();
            await app.StartAsync(Ct);
            return new Workshop(app, clock);
        }

        private async Task<HttpResponseMessage> Send(HttpMethod method, string path, HttpContent? content, string user)
        {
            using var request = new HttpRequestMessage(method, path) { Content = content };
            request.Headers.Add("X-User", user);
            if (method == HttpMethod.Post)
                request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            return await _client.SendAsync(request, Ct);
        }

        public Task<HttpResponseMessage> Post(string path, string json, string user = "mo") => Send(HttpMethod.Post, path, new StringContent(json, Encoding.UTF8, "application/json"), user);

        public Task<HttpResponseMessage> Write(string guide, string json, string user = "mo") => Post($"/repair-guides/{guide}/write-repair-guide", json, user);

        public async Task Saved(string guide, string json)
        {
            using var answer = await Write(guide, json);
            Assert.True(answer.IsSuccessStatusCode, $"{answer.StatusCode} {await answer.Content.ReadAsStringAsync(Ct)}");
        }

        public async Task<string> Add(string title)
        {
            using var answer = await Post("/repair-guides", $$"""{"title":"{{title}}"}""");
            return (string)JsonNode.Parse(await answer.Content.ReadAsStringAsync(Ct))!["id"]!;
        }

        public async Task<string> Upload(string guide, string user)
        {
            using var answer = await Send(HttpMethod.Post, $"/repair-guides/{guide}/pictures", new ByteArrayContent(Jpeg) { Headers = { ContentType = new MediaTypeHeaderValue("image/jpeg") } }, user);
            Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
            var stored = JsonNode.Parse(await answer.Content.ReadAsStringAsync(Ct))!;
            Assert.Equal(1, (int)stored["size"]!["width"]!);
            return (string)stored["file"]!["id"]!;
        }

        public async Task<HttpStatusCode> See(string guide, string picture, string user)
        {
            using var answer = await Send(HttpMethod.Get, $"/repair-guides/{guide}/pictures/{picture}", null, user);
            return answer.StatusCode;
        }

        public async ValueTask DisposeAsync()
        {
            _client.Dispose();
            await _app.DisposeAsync();
        }
    }
}
