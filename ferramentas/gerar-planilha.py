"""Gera o arquivo de métricas e uma amostra fictícia para validar os cálculos."""
import json
import re
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


pasta = Path("evidencias")
carga = json.loads((pasta / "carga.json").read_text(encoding="utf-8"))
tap = (pasta / "testes.tap").read_text(encoding="utf-8")
cobertura = float(re.search(r"^# all files +\| +([\d.]+)", tap, re.M)[1]) / 100
nominal = carga["etapas"][0]

# Tempos, desfechos e notas inventados exclusivamente para testar as fórmulas.
sessões = [
    (28, "Concluiu", 5), (36, "Concluiu", 5), (45, "Concluiu", 4),
    (52, "Concluiu", 5), (41, "Concluiu", 4), (55, "Concluiu", 4),
    (59, "Concluiu", 5), (50, "Concluiu", 4), (71, "Concluiu", 3),
    (None, "Desistiu", 2),
]
previstas, falhas = 43_200, 180
horas = [6, 10]
no_prazo = sum(tempo is not None and tempo <= 60 and estado == "Concluiu" for tempo, estado, _ in sessões)
satisfeitos = sum(nota >= 4 for _, _, nota in sessões)
simulação = {
    "origem": "Dados fictícios para verificar cálculo e interpretação dos indicadores",
    "sondagensPrevistas": previstas, "sondagensBemSucedidas": previstas - falhas,
    "falhasSondagem": falhas, "disponibilidadePct": (previstas - falhas) / previstas * 100,
    "orcamentoMinutosRestantes": int(previstas * 0.005) - falhas,
    "sessoes": [{"tempoSegundos": tempo, "estado": estado, "nota": nota} for tempo, estado, nota in sessões],
    "tarefasNoPrazo": no_prazo, "satisfacaoPct": satisfeitos / len(sessões) * 100,
    "horasCorrecao": horas, "mttrHoras": sum(horas) / len(horas),
    "defeitosPorVersao": len(horas),
}
(pasta / "metricas-simuladas.json").write_text(
    json.dumps(simulação, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
)

wb = Workbook()
wb.properties.creator = "Raízes do Nordeste · QA demonstrativo"
wb.properties.title = "Planilha de métricas de qualidade"
indicadores = wb.active
indicadores.title = "Indicadores"
indicadores.append(["ID", "Indicador", "Meta", "Observado localmente", "Exemplo simulado", "Fonte e decisão"])
for linha in [
    ("M01", "Defeitos por versão", "Zero críticos abertos", "Sem série de defeitos", "='Dados simulados'!B8", "Registro de defeitos por versão. Triar e retestar."),
    ("M02", "Cobertura de linhas", "≥ 80%", cobertura, None, "testes.tap. Ampliar cobertura dos módulos de risco."),
    ("M03", "Tempo de resposta · média / P95", "Média < 2 s e P95 ≤ 2 s", "='Carga observada'!F2", None, "carga.json. Média em ms na coluna D. Ver P95 na aba de carga."),
    ("M04", "Disponibilidade mensal", "≥ 99,5%", "A01 mediu prontidão local", "='Dados simulados'!B5", "Sondagens por minuto. Monitorar tempo de indisponibilidade."),
    ("M05", "Satisfação do usuário", "≥ 85% com n ≥ 10", "Sessões planejadas", "='Dados simulados'!B9", "Notas 4 ou 5 ÷ notas válidas. Investigar dificuldades."),
    ("M06", "Tempo médio de correção", "< 24 h para críticos", "Sem amostra de correções", "='Dados simulados'!B7", "Horas de registro à correção validada. Revisar triagem."),
]:
    indicadores.append(linha)
for endereço in ("D3", "E5", "E6"):
    indicadores[endereço].number_format = "0.00%"
indicadores["D4"].number_format = "0.00"

medidas = wb.create_sheet("Carga observada")
medidas.append(["Etapa", "Usuários", "Requisições", "HTTP 200", "HTTP 422", "Média (ms)", "P95 (ms)", "Máximo (ms)", "Inesperadas"])
for i, etapa in enumerate(carga["etapas"], start=1):
    medidas.append([f"L0{i}", etapa["usuarios"], etapa["total"], etapa["contagens"]["200"],
                   etapa["contagens"]["422"], etapa["mediaMs"], etapa["p95Ms"], etapa["maxMs"], etapa["inesperadas"]])

amostra = wb.create_sheet("Dados simulados")
amostra.append(["Cenário fictício", "Valor", "Regra ou finalidade"])
amostra.append(["Sondagens previstas", previstas, "30 dias × 24 horas × 60 minutos"])
amostra.append(["Falhas de sondagem", falhas, "Falhas na verificação combinada"])
amostra.append(["Sondagens bem-sucedidas", "=B2-B3", "Total menos falhas"])
amostra.append(["Disponibilidade mensal", "=B4/B2", "Sondagens bem-sucedidas ÷ previstas"])
amostra.append(["Saldo de indisponibilidade", "=INT(B2*0.005)-B3", "Minutos restantes no limite de 0,5%"])
amostra.append(["MTTR", "=AVERAGE(B24:B25)", "Horas de correção de defeitos críticos"])
amostra.append(["Defeitos por versão", "=COUNT(B24:B25)", "Hipótese de uma versão com os dois defeitos encerrados"])
amostra.append(["Satisfação", "=COUNTIF(D13:D22,\">=4\")/COUNT(D13:D22)", "Notas 4 ou 5 ÷ notas válidas"])
amostra.append(["Tarefas no prazo", "=COUNTIFS(B13:B22,\"<=60\",C13:C22,\"Concluiu\")", "Até 60 s com conclusão sem ajuda"])
amostra.append([])
amostra.append(["Sessão", "Tempo (s)", "Estado", "Nota"])
for i, (tempo, estado, nota) in enumerate(sessões, start=1):
    amostra.append([i, tempo, estado, nota])
amostra.append(["Defeito crítico simulado", "Tempo de correção (h)"])
for i, tempo in enumerate(horas, start=1):
    amostra.append([f"S{i}", tempo])
for endereço in ("B5", "B9"):
    amostra[endereço].number_format = "0.00%"

for planilha, larguras in [
    (indicadores, (9, 29, 24, 25, 19, 53)),
    (medidas, (13, 14, 19, 14, 14, 16, 14, 17, 18)),
    (amostra, (32, 25, 54, 13)),
]:
    planilha.freeze_panes = "B2"
    for coluna, largura in enumerate(larguras, start=1):
        planilha.column_dimensions[get_column_letter(coluna)].width = largura
    for linha in planilha.iter_rows():
        é_cabeçalho = linha[0].row == 1 or (planilha is amostra and linha[0].row in (12, 23))
        for célula in linha:
            célula.alignment = Alignment(vertical="center", wrap_text=True)
            if é_cabeçalho:
                célula.fill = PatternFill("solid", fgColor="3C2D21")
                célula.font = Font(bold=True, color="FFFFFF")
        if planilha is indicadores:
            planilha.row_dimensions[linha[0].row].height = 35

wb.save(pasta / "planilha-metricas.xlsx")
print(f"Planilha e amostra geradas. {no_prazo} tarefas no prazo, {satisfeitos} notas satisfeitas e MTTR de {simulação['mttrHoras']:.0f} h na amostra fictícia.")
