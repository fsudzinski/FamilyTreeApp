# Production image: the API also serves the built frontend, so the app is one container
# behind Caddy. Build it on the server itself (e.g. the ARM Oracle VM): all base images
# are multi-architecture, so the same file works on ARM and x86.

# ---- Frontend: static files ----
FROM node:22-alpine AS frontend
WORKDIR /src
COPY familytree-frontend/package.json familytree-frontend/package-lock.json ./
RUN npm ci
COPY familytree-frontend/ ./
# The app calls the API on the same address ("/api"), so VITE_API_URL is left unset.
RUN npm run build

# ---- API ----
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api
WORKDIR /src
COPY FamilyTreeApp.Api/FamilyTreeApp.Api.csproj FamilyTreeApp.Api/
RUN dotnet restore FamilyTreeApp.Api/FamilyTreeApp.Api.csproj
COPY FamilyTreeApp.Api/ FamilyTreeApp.Api/
RUN dotnet publish FamilyTreeApp.Api/FamilyTreeApp.Api.csproj -c Release -o /app --no-restore

# ---- Runtime ----
FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=api /app ./
COPY --from=frontend /src/dist ./wwwroot
# The .NET image already listens on port 8080 (ASPNETCORE_HTTP_PORTS).
ENV ASPNETCORE_ENVIRONMENT=Production
# Run as the unprivileged user that the .NET images provide.
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "FamilyTreeApp.Api.dll"]
