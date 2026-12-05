import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIVE_MODEL = "gemini-4-live";
const TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const NEW_SESSION_TTL_MS = 2 * 60 * 1000; // 2 minutes

async function mintEphemeralToken(
  apiKey: string,
  apiVersion: "v1beta" | "v1alpha",
  expireTime: string,
  newSessionExpireTime: string,
) {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion },
  });

  return ai.authTokens.create({
    config: {
      uses: 3,
      expireTime,
      newSessionExpireTime,
    },
  });
}

export async function POST() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is missing on the server. Set GEMINI_API_KEY in .env.local or Cloud Run environment variables.",
      },
      { status: 500 },
    );
  }

  const now = Date.now();
  const expireTime = new Date(now + TOKEN_TTL_MS).toISOString();
  const newSessionExpireTime = new Date(now + NEW_SESSION_TTL_MS).toISOString();

  try {
    let authToken;
    try {
      authToken = await mintEphemeralToken(
        apiKey,
        "v1beta",
        expireTime,
        newSessionExpireTime,
      );
    } catch (betaErr) {
      const msg =
        betaErr instanceof Error ? betaErr.message : String(betaErr ?? "");
      if (
        msg.includes("404") ||
        msg.includes("NOT_FOUND") ||
        msg.toLowerCase().includes("v1alpha")
      ) {
        authToken = await mintEphemeralToken(
          apiKey,
          "v1alpha",
          expireTime,
          newSessionExpireTime,
        );
      } else {
        throw betaErr;
      }
    }

    if (!authToken?.name) {
      return NextResponse.json(
        { error: "Gemini API returned an empty ephemeral auth token." },
        { status: 502 },
      );
    }

    return NextResponse.json({
      token: authToken.name,
      model: LIVE_MODEL,
      expiresAt: expireTime,
    });
  } catch (err) {
    console.error("[api/token] Failed to mint ephemeral token:", err);
    return NextResponse.json(
      {
        error: "Failed to mint ephemeral Gemini Live token.",
        details: err instanceof Error ? err.message : String(err),
      },
      { status: 502 },
    );
  }
}
