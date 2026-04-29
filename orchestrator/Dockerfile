FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install -y gcc ffmpeg && rm -rf /var/lib/apt/lists/*
COPY orchestrator/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY orchestrator/ ./
COPY prompts/ /app/prompts/
COPY config/ /app/config/
EXPOSE 9000
CMD ["python", "main.py"]
