using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

namespace Rentals;

/// <summary>
/// The two endpoints for the pictures of the plans, hand-written because the rights are the application's: who may change a plan uploads, who
/// may read what has the plan sees them. Which events keep them is generated (<see cref="RentalsFiles"/>).
/// </summary>
public static class PlanPictures
{
    public static void MapPlanPictures(this IEndpointRouteBuilder app)
    {
        app.MapPlanPictures<Station>("/stations/{id}/plan/pictures", RentalsFiles.PlanScopeOf, static id => new DrawStation(id, PlanSheets.Empty));
        app.MapPlanPictures<Area>("/areas/{id}/plan/pictures", RentalsFiles.PlanScopeOf, static id => new DrawArea(id, PlanSheets.Empty));
        app.MapPlanPictures<BikeModel>("/bike-models/{id}/drawings/pictures", RentalsFiles.PlanScopeOf, static id => new DrawBikeModel(id, PlanSheets.Empty));
        // the plans in a fact sheet's entries: nothing of theirs is generated, so their scope is hand-written too
        app.MapPlanPictures<FactSheet>("/fact-sheets/{id}/entries/pictures", FactSheet.PicturesOf, static id => new WriteFactSheet(id, []));
    }

    private static void MapPlanPictures<T>(this IEndpointRouteBuilder app, string route, Func<Id<T>, string> scopeOf, Func<Id<T>, IChange<T>> change)
        where T : AggregateRoot<T>, IAggregateRoot<T>
    {
        app.MapPost(route, (RequestDelegate)(async http =>
        {
            var web = ChangeEndpoints.Of(http);
            if (await Load<T>(http, web) is not { } owner)
                return;
            var context = new ChangeContext(web.Edge(http).Context, http.RequestServices.GetRequiredService<TimeProvider>().GetUtcNow());
            if ((await http.RequestServices.GetRequiredService<IChangeAuthorization>().Check(change(owner.Id), owner, context, http.User, http.RequestAborted)).TryGetValue(out Violation? denied))
            {
                await web.Problem(http, denied);
                return;
            }

            var stored = await http.RequestServices.GetRequiredService<IScopedFileStore>()
                .Put(context.Operation, scopeOf(owner.Id), http.Request.Body, http.Request.ContentType, PlanLimits.Picture, http.RequestAborted);
            if (stored.TryGetValue(out Violation? refused))
                await web.Problem(http, refused);
            else
                await http.Response.WriteAsJsonAsync(stored.GetValueOrThrow(), PlanPicturesJson.Default.StoredFile);
        })).RequireAuthorization().ExcludeFromDescription();

        app.MapGet(route + "/{picture}", (RequestDelegate)(async http =>
        {
            var web = ChangeEndpoints.Of(http);
            if (!Id<IFile>.TryParse(http.Request.RouteValues["picture"] as string, null, out var picture))
                await web.Problem(http, FileErrors.NotFound());
            else if (await Load<T>(http, web) is { } owner)
                await web.WriteScopedFile(http, await http.RequestServices.GetRequiredService<IScopedFileStore>()
                    .Open(web.Edge(http).Context, scopeOf(owner.Id), picture, http.RequestAborted));
        })).RequireAuthorization().ExcludeFromDescription();
    }

    /// <summary>What has the plan, or null when the caller may not read it or it isn't there: the request is answered then.</summary>
    private static async ValueTask<T?> Load<T>(HttpContext http, ChangeEndpoints web) where T : AggregateRoot<T>, IAggregateRoot<T>
    {
        if (Id<T>.TryParse(http.Request.RouteValues["id"] as string, null, out var id))
            return await web.Load(http, id);
        await web.Problem(http, FileErrors.NotFound());
        return null;
    }
}

[JsonSourceGenerationOptions(System.Text.Json.JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(StoredFile))]
internal sealed partial class PlanPicturesJson : JsonSerializerContext;
