const { validate } = require(require("path").resolve(process.argv[2]));
const staff = ["Imende Gustavo Jorge", "Colman Francisco Javier", "Varas Iglesias Leandro Daniel", "Varas Iglesias Nahuel Nicolás", "Segovia José María"];
const ctx = {
  montaje: "", montajesDisponibles: ["mecanico", "pem"],
  fields: [
    { key: "operarios", label: "Tareas realizadas por", type: "people", required: true },
    { key: "tareas", label: "Tareas realizadas", type: "textarea", required: true },
    { key: "fotos", label: "Imágenes", type: "images", required: false },
    { key: "dificultades", label: "Dificultades", type: "textarea", required: false },
    { key: "planificadas", label: "Tareas planificadas", type: "textarea", required: true },
    { key: "cant", label: "Cantidad de válvulas", type: "number", required: false },
    { key: "prueba", label: "¿Se hizo prueba hidráulica?", type: "yesno", required: false },
    { key: "zona", label: "Zona", type: "select", required: false, options: ["Sala de proceso", "Depósito"] },
  ],
  values: { tareas: "", planificadas: "" }, staff,
};
const F = (key, status, extra = {}) => ({ key, status, kind: "nuevo", value_text: null, value_list: null, value_bool: null, value_number: null, note: null, ...extra });
const raw = {
  fields: [
    F("_montaje", "completado", { value_text: "mecanico" }),
    F("operarios", "completado", { value_list: ["Gustavo", "Francisco Colman", "Varas", "Pedro"] }),
    F("tareas", "completado", { value_text: "- Se montaron las 4 válvulas con sus soportes." }),
    F("fotos", "completado", { value_text: "foto" }),
    F("inventado", "completado", { value_text: "x" }),
    F("dificultades", "completado", { value_text: "  " }),
    F("planificadas", "no_mencionado", { value_text: "algo que no debería quedar" }),
    F("cant", "completado", { value_text: "tres" }),
    F("prueba", "no_mencionado"),
    F("zona", "completado", { value_text: "Techo" }),
  ],
  missing: [{ key: "planificadas", question: "¿Qué tienen previsto para mañana?" }],
  spoken_reply: "",
};
const r = validate(raw, ctx, "dictado de prueba");
const by = Object.fromEntries(r.fields.map((f) => [f.key, f]));
const ok = (c, m) => console.log((c ? "✔" : "✘ FALLA") + " " + m);
ok(by._montaje.status === "completado" && by._montaje.value === "mecanico", "tipo de montaje válido se acepta");
ok(JSON.stringify(by.operarios.value) === JSON.stringify(["Imende Gustavo Jorge", "Colman Francisco Javier", "Pedro"]), "nombres → lista de personal: " + JSON.stringify(by.operarios.value));
ok(by.operarios.status === "revisar" && /Varas.*puede ser/.test(by.operarios.note) && /Pedro.*no está/.test(by.operarios.note), "ambiguo y desconocido quedan para revisar: " + by.operarios.note);
ok(!by.fotos && !by.inventado, "se ignoran imágenes y campos que no existen");
ok(by.dificultades.status === "no_mencionado" && by.dificultades.value === null, "texto vacío → no mencionado");
ok(by.planificadas.value === null, "no mencionado no carga valor aunque la IA lo mande");
ok(by.cant.status === "revisar", "número inválido ('tres') → revisar");
ok(by.prueba.status === "no_mencionado" && by.prueba.value === null, "sí/no no mencionado ≠ 'No'");
ok(by.zona.status === "revisar" && by.zona.value === null, "opción inexistente → revisar sin valor");
ok(r.missing.map((m) => m.key).join() === "planificadas", "faltantes obligatorios: " + r.missing.map((m) => m.key).join());
ok(r.missing[0].question === "¿Qué tienen previsto para mañana?", "usa la pregunta de la IA");
ok(r.spoken_reply.includes("tareas planificadas"), "si la IA no manda respuesta hablada, se arma una: " + r.spoken_reply);
const r2 = validate({ fields: "basura", missing: null }, ctx, "x");
ok(r2.fields.length === 0 && r2.missing.length === 4, "respuesta rota de la IA no rompe nada (faltan 4 obligatorios)");
