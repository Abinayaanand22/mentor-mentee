import Link from "next/link";

export default function Missing() {
  return <main className="enter"><h1>Page not found</h1><p>This page does not exist, or your account cannot open it.</p><p><Link href="/">Go to your home page</Link></p></main>;
}
