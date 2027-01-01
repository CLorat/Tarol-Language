// Hand-written: how the pictures of a text or a plan go to the application's own endpoints and come back. Each picture belongs to
// one record, whose path says where its pictures are.
import { toViolation, type TarolClient } from '@clorat/tarol-client';

/** Sends and reads pictures as the person who is signed in. */
export function pictureFiles(client: TarolClient, token: () => Promise<string>) {
  return {
    /** Stores a picture and gives its id. A refusal is thrown as its code, which the editors say in words. */
    async store(path: string, picture: Blob, signal: AbortSignal): Promise<string> {
      const answer = await fetch(client.url(path), { method: 'POST', body: picture, signal, headers: { Authorization: `Bearer ${await token()}` } });
      if (!answer.ok) {
        // a refusal of the picture itself is an error of the field '' (File.PictureBroken), one of the right a code of its own; a 401 has no body
        const why = toViolation(answer.status, await answer.json().catch(() => undefined));
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- the editor says the code in words
        throw { code: why.kind === 'invalid' ? Object.values(why.errors).flat()[0] : why.code };
      }
      return ((await answer.json()) as { file: { id: string } }).file.id;
    },
    /** The bytes of one: an `<img>` can't send the sign-in, so the page asks for them. */
    async open(path: string, id: string): Promise<Blob> {
      const answer = await client.run<{ blob: Blob }>({ method: 'GET', path: `${path}/${id}`, file: true });
      if (!answer.ok) throw new Error(answer.status.toString());
      return answer.value.blob;
    },
  };
}
