using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

namespace Rentals;

/// <summary>
/// The two endpoints for the pictures in a repair guide's text, hand-written because the rights are the application's: who may write the text
/// uploads, who may read the guide sees them. Which events keep them is generated (<see cref="RentalsFiles"/>).
/// </summary>
public static class RepairGuidePictures
{
    public static void MapRepairGuidePictures(this IEndpointRouteBuilder app)
    {
        app.MapPost("/repair-guides/{repairGuide}/pictures", (RequestDelegate)(async http =>
        {
            var web = ChangeEndpoints.Of(http);
            if (await Scope(http, web, upload: true) is not { } scope)
                return;
            var stored = await http.RequestServices.GetRequiredService<IScopedFileStore>()
                .Put(web.Edge(http).Context, scope, http.Request.Body, http.Request.ContentType, FileRules.Pictures, http.RequestAborted);
            if (stored.TryGetValue(out Violation? refused))
                await web.Problem(http, refused);
            else
                await http.Response.WriteAsJsonAsync(stored.GetValueOrThrow(), RepairGuidePicturesJson.Default.StoredFile);
        })).RequireAuthorization().ExcludeFromDescription();

        app.MapGet("/repair-guides/{repairGuide}/pictures/{picture}", (RequestDelegate)(async http =>
        {
            var web = ChangeEndpoints.Of(http);
            if (!Id<IFile>.TryParse(http.Request.RouteValues["picture"] as string, null, out var picture))
                await web.Problem(http, FileErrors.NotFound());
            else if (await Scope(http, web, upload: false) is { } scope)
                await web.WriteScopedFile(http, await http.RequestServices.GetRequiredService<IScopedFileStore>()
                    .Open(web.Edge(http).Context, scope, picture, http.RequestAborted));
        })).RequireAuthorization().ExcludeFromDescription();
    }

    /// <summary>The scope the caller may use, or null when the request is answered already.</summary>
    private static async ValueTask<string?> Scope(HttpContext http, ChangeEndpoints web, bool upload)
    {
        if (!Id<RepairGuide>.TryParse(http.Request.RouteValues["repairGuide"] as string, null, out var id))
        {
            await web.Problem(http, FileErrors.NotFound());
            return null;
        }

        if (await web.Load(http, id) is not { } guide)
            return null;
        if (upload && (await http.RequestServices.GetRequiredService<IChangeAuthorization>().Check(new WriteRepairGuide(id, FormattedText.Empty, ""), guide,
            new ChangeContext(web.Edge(http).Context, http.RequestServices.GetRequiredService<TimeProvider>().GetUtcNow()), http.User, http.RequestAborted)).TryGetValue(out Violation? denied))
        {
            await web.Problem(http, denied);
            return null;
        }

        return RentalsFiles.ScopeOf(id);
    }
}

[JsonSourceGenerationOptions(System.Text.Json.JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(StoredFile))]
internal sealed partial class RepairGuidePicturesJson : JsonSerializerContext;
