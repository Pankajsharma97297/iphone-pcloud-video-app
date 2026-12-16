import { NextResponse } from "next/server";
import { getPCloudApiStatus, PCloudApiError } from "@/lib/pcloud-api";

export function pcloudErrorResponse(scope: string, fallbackMessage: string, error: unknown) {
  if (error instanceof PCloudApiError) {
    console.error(scope, {
      method: error.method,
      result: error.result,
      httpStatus: error.httpStatus,
      message: error.message,
    });
    return NextResponse.json(
      { error: error.message, pcloudResult: error.result },
      { status: getPCloudApiStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }

  console.error(scope, {
    errorType: error instanceof Error ? error.name : "UnknownError",
  });
  return NextResponse.json(
    { error: fallbackMessage },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}
