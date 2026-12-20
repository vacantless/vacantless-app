"use client";

import { useEffect, useState } from "react";
import { readCarry } from "@/components/tool-carry-store";

// S879a: on the create-workspace form, tells createOrganization that a free
// form is waiting in this browser, so the new account opens on its tenancy.
// Only the flag goes to the server, not the form's details.
export function CarryField() {
  const [has, setHas] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser storage after mount so server and browser HTML match
    setHas(readCarry() !== null);
  }, []);
  return has ? <input type="hidden" name="carry" value="1" /> : null;
}
