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
/// Hand-written: a repair guide's text over HTTP (D-97). The request may be as long as the longest text, in every script and with every letter
/// beyond ASCII escaped, while every other command keeps its 64 KiB. A picture stays once an event names it, which the generated AddRentalsFiles
/// says, and whoever may not write the text sends none (RepairGuidePictures).
/// </summary>
public sealed class RepairGuideRequestTests
{
    // one pixel's frame and scan of a JPEG
    private static readonly byte[] Jpeg = [0xFF, 0xD8, .. Convert.FromHexString("FFC0000B080001000101011100FFDA0008010100003F00D2FFD9")];

    // the same with what a camera writes beside it: who took it
    private static readonly byte[] Photo = [0xFF, 0xD8, 0xFF, 0xE1, 0x00, 0x20, .. "Exif\0\0"u8, .. Convert.FromHexString("49492A00080000000100980203000400000000"), .. "Mo\0\0\0"u8, .. Jpeg[2..]];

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
        // a link beside the picture: what the event keeps are the pictures, not everything the text names
        var text = FormattedText.Create([.. Showing(kept).Parts, Paragraph([new TextRun { Target = "guide", Id = guide }])]);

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

    [Fact]
    public async Task A_picture_whose_id_has_another_form_is_refused_at_its_part()
    {
        await using var workshop = await Workshop.Open();
        var text = Showing("no-such-picture");

        using var refused = await workshop.Write(await workshop.Add("Change a tube"), Body(text, FormattedText.Empty.Mark()));

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var errors = JsonNode.Parse(await refused.Content.ReadAsStringAsync(Ct))!["errors"]!;
        Assert.Equal("Text.ImageUnknown", (string)errors[$"text.{text.Parts[0].Id}"]![0]!);
    }

    [Fact]
    public async Task Who_may_only_read_a_guide_sees_its_pictures_and_sends_none()
    {
        await using var workshop = await Workshop.Open();
        var guide = await workshop.Add("Change a tube");
        var picture = await workshop.Upload(guide, "mo");
        await workshop.Saved(guide, Body(Showing(picture), FormattedText.Empty.Mark()));

        using var sent = await workshop.Send(guide, Jpeg, "rita", Workshop.Reader);

        Assert.Equal(HttpStatusCode.Forbidden, sent.StatusCode);
        Assert.Equal(HttpStatusCode.OK, await workshop.See(guide, picture, "rita", Workshop.Reader));
        Assert.Equal(HttpStatusCode.Forbidden, await workshop.See(guide, picture, "rolf", "rider"));
    }

    [Fact]
    public async Task What_the_camera_wrote_beside_a_picture_is_not_stored()
    {
        await using var workshop = await Workshop.Open();
        var guide = await workshop.Add("Change a tube");

        var picture = await workshop.Upload(guide, "mo", Photo);

        Assert.Equal(Jpeg, await workshop.Bytes(guide, picture));
    }

    private static FormattedText Showing(string picture) => FormattedText.Create([new TextPart { Kind = TextPartKinds.Image, Image = picture, Alt = "The valve" }]);

    private sealed class MovableClock : TimeProvider
    {
        public TimeSpan Ahead { get; set; }

        public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + Ahead;
    }

    /// <summary>The rentals over HTTP, for two mechanics and for somebody who only reads the guides.</summary>
    private sealed class Workshop : IAsyncDisposable
    {
        /// <summary>A role the model doesn't have: every role there that reads a guide also writes it.</summary>
        public const string Reader = "reader";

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
            builder.Services.AddTarol(GeneratedModule.Module.With(new SecurityModule(roles =>
                {
                    RentalsSecurity.Map(roles);
                    roles.Role(Reader).May<Read<RepairGuide>>();
                })))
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
                http.User = new ClaimsPrincipal(new ClaimsIdentity([new("sub", http.Request.Headers["X-User"].ToString()), new("tenant", tenant.Value.ToString()), new("role", http.Request.Headers["X-Role"].ToString())], "test", "sub", "role"));
                return next(http);
            });
            app.UseAuthorization();
            app.MapModules();
            app.MapRepairGuidePictures();
            await app.StartAsync(Ct);
            return new Workshop(app, clock);
        }

        private async Task<HttpResponseMessage> Send(HttpMethod method, string path, HttpContent? content, string user, string role = "mechanic")
        {
            using var request = new HttpRequestMessage(method, path) { Content = content };
            request.Headers.Add("X-User", user);
            request.Headers.Add("X-Role", role);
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

        public Task<HttpResponseMessage> Send(string guide, byte[] picture, string user, string role = "mechanic")
            => Send(HttpMethod.Post, $"/repair-guides/{guide}/pictures", new ByteArrayContent(picture) { Headers = { ContentType = new MediaTypeHeaderValue("image/jpeg") } }, user, role);

        public async Task<string> Upload(string guide, string user, byte[]? picture = null)
        {
            using var answer = await Send(guide, picture ?? Jpeg, user);
            Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
            var stored = JsonNode.Parse(await answer.Content.ReadAsStringAsync(Ct))!;
            Assert.Equal(1, (int)stored["size"]!["width"]!);
            return (string)stored["file"]!["id"]!;
        }

        public async Task<HttpStatusCode> See(string guide, string picture, string user, string role = "mechanic")
        {
            using var answer = await Send(HttpMethod.Get, $"/repair-guides/{guide}/pictures/{picture}", null, user, role);
            return answer.StatusCode;
        }

        public async Task<byte[]> Bytes(string guide, string picture)
        {
            using var answer = await Send(HttpMethod.Get, $"/repair-guides/{guide}/pictures/{picture}", null, "mo");
            Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
            return await answer.Content.ReadAsByteArrayAsync(Ct);
        }

        public async ValueTask DisposeAsync()
        {
            _client.Dispose();
            await _app.DisposeAsync();
        }
    }
}
