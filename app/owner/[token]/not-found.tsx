// S852b: an owner link that was turned off or mistyped.
export default function OwnerLinkNotFound() {
  return (
    <main className="mx-auto max-w-xl px-6 py-20 text-center">
      <h1 className="text-xl font-bold text-gray-900">This link is not active</h1>
      <p className="mt-2 text-sm text-gray-600">
        It may have been turned off. Ask the person who sent it for a new link.
      </p>
    </main>
  );
}
