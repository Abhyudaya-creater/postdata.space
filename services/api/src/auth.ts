import { OAuth2Client, type TokenPayload } from "google-auth-library";
import type { IncomingMessage } from "node:http";

export type AuthenticatedUser = {
  subject: string;
  email?: string | undefined;
  emailVerified?: boolean | undefined;
};

export type AuthResult =
  | { authenticated: true; user: AuthenticatedUser }
  | { authenticated: false; status: 401 | 503; error: string; message: string };

const verifier = new OAuth2Client();

function bearerToken(request: IncomingMessage): string {
  const authorization = request.headers.authorization ?? "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

function isGoogleIssuer(issuer: string | undefined): boolean {
  return issuer === "https://accounts.google.com" || issuer === "accounts.google.com";
}

function userFromPayload(payload: TokenPayload): AuthenticatedUser | null {
  if (!payload.sub) return null;
  return {
    subject: payload.sub,
    email: payload.email,
    emailVerified: payload.email_verified,
  };
}

export async function authenticateApiRequest(request: IncomingMessage): Promise<AuthResult> {
  const token = bearerToken(request);
  if (!token) {
    return { authenticated: false, status: 401, error: "UNAUTHORIZED", message: "A Google identity token is required." };
  }

  const audience = process.env.POSTDATA_GOOGLE_OIDC_AUDIENCE;
  if (!audience) {
    return { authenticated: false, status: 503, error: "AUTH_NOT_CONFIGURED", message: "Google OIDC audience is not configured." };
  }

  try {
    const ticket = await verifier.verifyIdToken({ idToken: token, audience });
    const payload = ticket.getPayload();
    if (!payload || !isGoogleIssuer(payload.iss)) {
      return { authenticated: false, status: 401, error: "INVALID_ID_TOKEN", message: "The Google identity token issuer is invalid." };
    }

    const user = userFromPayload(payload);
    if (!user) {
      return { authenticated: false, status: 401, error: "INVALID_ID_TOKEN", message: "The Google identity token has no user subject." };
    }

    return { authenticated: true, user };
  } catch {
    return { authenticated: false, status: 401, error: "INVALID_ID_TOKEN", message: "The Google identity token is invalid or expired." };
  }
}
