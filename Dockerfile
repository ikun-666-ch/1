# Package locally first: mvn -f backend/pom.xml package
# The deployment image needs only a JRE; no Maven, Python or Node runtime.
FROM eclipse-temurin:21-jre-jammy
WORKDIR /app
COPY backend/target/campus-parcel-0.4.0.jar /app/app.jar
ENV JAVA_TOOL_OPTIONS="-Xms128m -Xmx384m -XX:MaxMetaspaceSize=192m -XX:ReservedCodeCacheSize=64m -XX:MaxDirectMemorySize=64m -XX:ActiveProcessorCount=2 -Xss512k"
EXPOSE 8000
CMD ["java", "-jar", "/app/app.jar"]
