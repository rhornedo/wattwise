const $ = (s) => document.getElementById(s);
const show = (s, v) => {
  $(s).textContent = v;
};
function save(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function choices(id, options) {
  $(id).replaceChildren(...options.map(([v, l]) => new Option(l, v)));
}
function cell(tag, text, cl = "") {
  const d = document.createElement(tag);
  d.textContent = text;
  d.className = cl;
  return d;
}
function table(id, rows) {
  $(id).replaceChildren(
    ...rows.map((row) => {
      let tr = document.createElement("tr");
      row.forEach((value) => tr.append(cell("td", value)));
      return tr;
    }),
  );
}
function val(id) {
  return $(id).value;
}
