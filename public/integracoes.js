const form = document.querySelector("#connectForm");
const button = document.querySelector("#connectButton");
const message = document.querySelector("#integrationMessage");

form.addEventListener("submit", async event => {
  event.preventDefault();
  button.disabled = true;
  button.textContent = "Preparando conexão…";
  message.textContent = "";
  try {
    const response = await fetch("/api/integrations/melhor-envio/start", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-setup-key": document.querySelector("#setupKey").value },
      body: "{}"
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não foi possível iniciar a conexão.");
    window.location.assign(result.authorizeUrl);
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
    button.textContent = "Conectar minha conta";
  }
});
