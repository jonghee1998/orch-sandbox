// next/server 대신: 라우트가 쓰는 NextResponse.json만 표준 Response로 흉내 낸다.
export class NextResponse extends Response {
  static json(body, init) { return Response.json(body, init); }
}
