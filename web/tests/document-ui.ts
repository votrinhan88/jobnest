import { within } from "@testing-library/react";
import { userEvent } from "@/tests/user-event";


export async function chooseDocumentAction(name: string, scope = document.body) {
  const ui = within(scope);
  await userEvent.click(await ui.findByRole("button", { name: "More actions" }));
  await userEvent.click(ui.getByRole("menuitem", { name }));
}

export async function linkDocumentJob(id: string) {
  await chooseDocumentAction("Link job");
  const ui = within(document.body);
  await userEvent.selectOptions(await ui.findByRole("combobox", { name: "Job" }), id);
  await userEvent.click(ui.getByRole("button", { name: "Link" }));
}
